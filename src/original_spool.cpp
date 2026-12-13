#include "original_spool.h"
#include "original_spool_flow.h"
#include "original_spool_page.h"
#include "api.h"
#include "scale.h"
#include "nfc.h"
#include <HTTPClient.h>
#include <Preferences.h>

namespace {
using namespace original;

struct Scan {
    char uid[15] = {};
    uint32_t session = 0;
    State state = State::Waiting;
    int grams = 0;
    int spool = 0;
};
struct Choice {
    Action action = Action::Scan;
    int selected = 0;
    int tare = 0;
    bool queued = false;
};
portMUX_TYPE mux = portMUX_INITIALIZER_UNLOCKED;
Scan current;
Choice choice;

Scan snapshot() {
    portENTER_CRITICAL(&mux);
    Scan s = current;
    portEXIT_CRITICAL(&mux);
    return s;
}

class Inventory {
    const String base;
    const String uid;
    Preferences prefs;
    bool opened = false;

    int request(const String& path, const char* method, JsonDocument& result,
                JsonDocument& filter, const String& body = "") {
        HTTPClient http;
        http.useHTTP10(true); // Decode the filtered JSON directly from a non-chunked stream.
        http.setTimeout(4000);
        http.setConnectTimeout(3000);
        if (!http.begin(base + "/api/v1/" + path)) return -1;
        http.addHeader("Content-Type", "application/json");
        int status = http.sendRequest(method, body);
        if (status >= 200 && status < 300) {
            if (deserializeJson(result, http.getStream(), DeserializationOption::Filter(filter))) status = -1;
        }
        http.end();
        return status;
    }
public:
    Inventory(String url, const char* tag) : base(url), uid(tag) {
        // Numeric spool IDs are local to a Spoolman instance.
        uint32_t hash = 2166136261u;
        for (unsigned i = 0; i < url.length(); ++i) hash = (hash ^ uint8_t(url[i])) * 16777619u;
        char name[16];
        snprintf(name, sizeof(name), "spool-%08lx", (unsigned long)hash);
        if (base.length() && prefs.begin(name, false)) {
            if (!prefs.isKey("server")) prefs.putString("server", base);
            opened = prefs.getString("server") == base;
        }
    }
    bool load(int& id) {
        if (!opened) return false;
        id = prefs.getInt(uid.c_str(), 0);
        return id != 0 || !prefs.isKey(uid.c_str());
    }
    bool save(int id) {
        if (!opened) return false;
        if (id == 0) return prefs.remove(uid.c_str());
        return prefs.putInt(uid.c_str(), id) == sizeof(int32_t);
    }
    int recover(int filament) {
        // Search the atomic create marker on the server, including archived records.
        JsonDocument filter;
        filter[0]["id"] = true;
        filter[0]["extra"]["nfc_id"] = true;
        filter[0]["archived"] = true;
        int match = 0;
        for (int offset = 0; ; offset += 32) {
            JsonDocument page;
            String query = "spool?allow_archived=true&sort=id:asc&limit=32&filament.id=" +
                String(filament) + "&offset=" + String(offset);
            if (request(query, "GET", page, filter) != 200 || !page.is<JsonArray>()) return -1;
            for (JsonObject row : page.as<JsonArray>()) {
                String marker = row["extra"]["nfc_id"] | "";
                if (marker != "\"" + uid + "\"") continue;
                if (match || (row["archived"] | false)) return -1;
                match = row["id"] | 0;
                if (!match) return -1;
            }
            if (page.size() < 32) return match;
        }
    }
    int create(int filament, int tare, int gross) {
        JsonDocument data, result, filter;
        data["filament_id"] = filament;
        data["spool_weight"] = tare;
        // Start inventory at the measured net weight, including partially used rolls.
        data["used_weight"] = 0;
        data["initial_weight"] = gross - tare;
        data["extra"]["nfc_id"] = "\"" + uid + "\"";
        String payload;
        serializeJson(data, payload);
        filter["id"] = true;
        int status = request("spool", "POST", result, filter, payload);
        if (status == 400 || status == 404 || status == 422) return -2;
        return (status == 200 || status == 201) ? (result["id"] | 0) : 0;
    }
    bool measurable(int id, int gross, int suppliedTare) {
        JsonDocument result, filter;
        filter["id"] = true;
        filter["archived"] = true;
        filter["spool_weight"] = true;
        filter["filament"]["spool_weight"] = true;
        if (request("spool/" + String(id), "GET", result, filter) != 200 ||
            (result["id"] | 0) != id || (result["archived"] | false)) return false;
        float tare = result["spool_weight"].isNull() ?
            result["filament"]["spool_weight"].as<float>() : result["spool_weight"].as<float>();
        if (tare > 0) return gross >= tare;
        // Only explicit enrollment can supply a missing tare, never a later rescan.
        if (suppliedTare <= 0 || suppliedTare > gross) return false;
        result.clear();
        String patch = "{\"spool_weight\":" + String(suppliedTare) + "}";
        return request("spool/" + String(id), "PATCH", result, filter, patch) == 200 &&
               result["spool_weight"].as<int>() == suppliedTare;
    }
    bool measure(int id, int gross) {
        JsonDocument result, filter;
        filter["id"] = true;
        int status = request("spool/" + String(id) + "/measure", "PUT", result, filter,
                             "{\"weight\":" + String(gross) + "}");
        return status == 200 && (result["id"] | 0) == id;
    }
};

void worker(void*) {
    uint32_t previous = 0;
    StableWeight stable;
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(150));
        Scan scan = snapshot();
        if (previous != scan.session) { stable = StableWeight(); previous = scan.session; }
        if (!scan.uid[0] || scan.state == State::Done) continue;
        int grams = weight;
        bool usable = scaleCalibrated && !scaleCalibrationActive && !scaleTareRequest &&
                      !nfcWriteInProgress && !pauseMainTask;
        bool ready = stable.sample(usable ? grams : 0, millis());
        Choice job;
        bool run = false;
        portENTER_CRITICAL(&mux);
        if (scan.session == current.session) {
            current.grams = ready ? grams : 0;
            if (!ready) {
                choice = Choice();
                if (current.state == State::Choose) current.state = State::Settling;
            } else if (current.state == State::Settling || choice.queued) {
                job = choice;
                choice = Choice();
                current.state = State::Busy;
                run = true;
            }
        }
        portEXIT_CRITICAL(&mux);
        if (!run) continue;
        String url = spoolmanUrl;
        while (url.endsWith("/")) url.remove(url.length() - 1);
        Inventory inventory(url, scan.uid);
        Result result = process(inventory, job.action, job.selected, job.tare, grams);
        portENTER_CRITICAL(&mux);
        if (current.session == scan.session) {
            current.state = result.state;
            current.spool = result.spool;
        }
        portEXIT_CRITICAL(&mux);
    }
}

const char* stateName(State s) {
    switch (s) {
    case State::Waiting: return "waiting";
    case State::Settling: return "settling";
    case State::Busy: return "busy";
    case State::Choose: return "choose";
    case State::Done: return "done";
    case State::Uncertain: return "uncertain";
    case State::Conflict: return "conflict";
    default: return "error";
    }
}
}

void observeOriginalTag(const uint8_t* uid, uint8_t length) {
    char key[15] = {};
    if (uid && (length == 4 || length == 7)) {
        static const char hex[] = "0123456789ABCDEF";
        for (unsigned i = 0; i < length; ++i) {
            key[2*i] = hex[uid[i] >> 4];
            key[2*i+1] = hex[uid[i] & 15];
        }
    }
    portENTER_CRITICAL(&mux);
    if (strcmp(key, current.uid) != 0) {
        current = Scan();
        strcpy(current.uid, key);
        current.session = esp_random() | 1u;
        current.state = key[0] ? State::Settling : State::Waiting;
        choice = Choice();
    }
    portEXIT_CRITICAL(&mux);
}

void setupOriginalSpools(AsyncWebServer& server) {
    if (xTaskCreate(worker, "original-spool", 8192, nullptr, 1, nullptr) != pdPASS) return;
    server.on("/original-spool", HTTP_GET, [](AsyncWebServerRequest* r) {
        r->send_P(200, "text/html; charset=utf-8", originalSpoolPage);
    });
    server.on("/api/original-spool", HTTP_GET, [](AsyncWebServerRequest* r) {
        Scan s = snapshot();
        JsonDocument doc;
        doc["session"] = String(s.session);
        doc["uid"] = s.uid;
        doc["state"] = stateName(s.state);
        doc["gross"] = s.grams;
        doc["spool"] = s.spool;
        String body;
        serializeJson(doc, body);
        auto* response = r->beginResponse(200, "application/json", body);
        response->addHeader("Cache-Control", "no-store");
        r->send(response);
    });
    server.on("/api/original-spool", HTTP_POST, [](AsyncWebServerRequest* r) {
        if (!r->hasHeader("X-FilaMan-Scan") || !r->hasParam("session", true) ||
            !r->hasParam("action", true)) { r->send(400); return; }
        const String session = r->getParam("session", true)->value();
        const String mode = r->getParam("action", true)->value();
        if (mode != "create" && mode != "bind" && mode != "retry") { r->send(400); return; }
        Choice next;
        next.action = mode == "create" ? Action::Create : mode == "bind" ? Action::Bind : Action::Scan;
        next.selected = r->hasParam("id", true) ? r->getParam("id", true)->value().toInt() : 0;
        next.tare = r->hasParam("tare", true) ? r->getParam("tare", true)->value().toInt() : 0;
        next.queued = true;
        Scan s = snapshot();
        if (session != String(s.session) || (next.action != Action::Scan && next.selected <= 0) ||
            (next.action == Action::Create && (next.tare <= 0 || next.tare > s.grams))) {
            r->send(409); return;
        }
        bool accepted = false;
        portENTER_CRITICAL(&mux);
        if (s.session == current.session && current.uid[0] && current.grams > 5 && !choice.queued &&
            (current.state == State::Choose ||
             (current.state == State::Uncertain && next.action != Action::Create) ||
             ((current.state == State::Error || current.state == State::Conflict) && next.action == Action::Scan))) {
            choice = next;
            accepted = true;
        }
        portEXIT_CRITICAL(&mux);
        r->send(accepted ? 202 : 409);
    });
}
