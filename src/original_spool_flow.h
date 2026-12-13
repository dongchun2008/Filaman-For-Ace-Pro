#pragma once
#include <stdint.h>
#include <stdlib.h>

namespace original {
enum class Action { Scan, Create, Bind };
enum class State { Waiting, Settling, Busy, Choose, Done, Uncertain, Error, Conflict };

struct Result {
    State state;
    int spool;
};

// Anchor to the first reading in the interval so slow drift cannot appear stable.
struct StableWeight {
    int anchor = 0;
    uint32_t since = 0;
    bool sample(int grams, uint32_t now) {
        if (grams <= 5 || anchor <= 5 || abs(grams - anchor) > 2) {
            anchor = grams;
            since = now;
            return false;
        }
        return now - since >= 3000;
    }
};

// A positive record binds a UID to a spool. A negative record is a durable
// create intent: after an ambiguous POST, reconcile that UID before any retry.
template<class Inventory>
Result process(Inventory& inventory, Action action, int selected, int tare, int gross) {
    int record = 0;
    if (gross <= 5 || !inventory.load(record)) return {State::Error, 0};
    if (record > 0 && action != Action::Scan) return {State::Conflict, record};
    if (record < 0) {
        int recovered = inventory.recover(-record);
        if (recovered < 0) return {State::Error, 0};
        if (recovered > 0) {
            if (!inventory.save(recovered)) return {State::Error, 0};
            record = recovered;
            if (action == Action::Bind && selected != record) return {State::Conflict, record};
        } else if (action != Action::Bind) return {State::Uncertain, 0};
    }
    if (record <= 0 && action == Action::Scan) return {State::Choose, 0};
    if (record <= 0 && selected <= 0) return {State::Error, 0};
    if (record <= 0 && action == Action::Create) {
        if (tare <= 0 || gross < tare) return {State::Error, 0};
        int existing = inventory.recover(selected);
        if (existing < 0) return {State::Error, 0};
        if (existing > 0) record = existing;
        else {
            if (!inventory.save(-selected)) return {State::Error, 0};
            int created = inventory.create(selected, tare, gross);
            if (created == -2 && inventory.save(0)) return {State::Error, 0};
            if (created <= 0 || !inventory.save(created)) return {State::Uncertain, 0};
            return {State::Done, created}; // The POST already stored the first net weight.
        }
    }
    if (record <= 0) record = selected;
    if (!inventory.measurable(record, gross, action == Action::Bind ? tare : 0)) return {State::Error, record};
    if (action != Action::Scan && !inventory.save(record)) return {State::Error, 0};
    if (!inventory.measure(record, gross)) return {State::Error, record};
    return {State::Done, record};
}
}
