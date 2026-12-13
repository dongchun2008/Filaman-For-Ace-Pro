#include "../src/original_spool_flow.h"
#include "../src/compact_ace.h"
#include <cassert>

static void testCompactAce() {
    uint8_t pages[40][4] = {};
    pages[4][0] = 0x7b;
    pages[4][2] = 0x65;
    pages[35][0] = '7';
    unsigned reads = 0, failedPage = 0;
    auto read = [&](unsigned page, uint8_t* out) {
        assert(page == 4 || (page >= 35 && page <= 39));
        ++reads;
        memcpy(out, pages[page], 4);
        return page != failedPage;
    };
    assert(ace::compactSpoolId(504, read) == 0 && reads == 0);
    assert(ace::compactSpoolId(144, read) == 7 && reads == 6);
    failedPage = 38;
    assert(ace::compactSpoolId(144, read) < 0);
    failedPage = 0;
    pages[35][2] = '9'; // Non-padding after the terminator is invalid.
    assert(ace::compactSpoolId(144, read) < 0);
    memset(&pages[35], '9', 20);
    assert(ace::compactSpoolId(144, read) < 0);
    memset(&pages[35], 0, 20);
    assert(ace::compactSpoolId(144, read) < 0);
    pages[4][0] = 3;
    assert(ace::compactSpoolId(144, read) == 0);
}

struct Inventory {
    int record = 0, remote = 0, creates = 0, measurements = 0;
    bool online = true, lostReply = false, expired = false;
    bool load(int& id) { id = record; return online; }
    bool save(int id) { record = id; return true; }
    int recover(int) { return online ? remote : -1; }
    int create(int, int tare, int gross) {
        assert(gross >= tare);
        ++creates;
        remote = 31;
        return lostReply ? 0 : remote;
    }
    bool measurable(int id, int gross, int) { return online && !expired && id > 0 && gross >= 200; }
    bool measure(int, int) { ++measurements; return online; }
};

int main() {
    testCompactAce();
    using namespace original;
    Inventory db;
    assert(process(db, Action::Scan, 0, 0, 1050).state == State::Choose);
    assert(process(db, Action::Create, 8, 200, 1050).spool == 31);
    assert(db.creates == 1 && db.measurements == 0);
    assert(process(db, Action::Scan, 0, 0, 850).spool == 31 && db.measurements == 1);
    assert(process(db, Action::Create, 8, 200, 850).state == State::Conflict && db.creates == 1);
    Inventory side;
    assert(process(side, Action::Bind, 31, 0, 850).spool == 31);
    assert(side.creates == 0 && side.measurements == 1);
    side.expired = true;
    assert(process(side, Action::Scan, 0, 0, 860).state == State::Error);
    assert(side.measurements == 1);
    Inventory interrupted;
    interrupted.lostReply = true;
    assert(process(interrupted, Action::Create, 8, 200, 1050).state == State::Uncertain);
    assert(interrupted.record == -8);
    assert(process(interrupted, Action::Scan, 0, 0, 1050).spool == 31);
    assert(interrupted.creates == 1);
    interrupted.record = -8; interrupted.remote = 0;
    assert(process(interrupted, Action::Create, 8, 200, 1050).state == State::Uncertain);
    assert(interrupted.creates == 1);
    assert(process(interrupted, Action::Bind, 67, 0, 1050).spool == 67);
    Inventory invalid;
    assert(process(invalid, Action::Create, 8, 200, 180).state == State::Error);
    assert(invalid.creates == 0 && invalid.record == 0);
    invalid.online = false;
    assert(process(invalid, Action::Create, 8, 200, 1050).state == State::Error);
    StableWeight stable;
    assert(!stable.sample(1000, 0));
    assert(!stable.sample(1002, 1500));
    assert(!stable.sample(1004, 3000));
    assert(stable.sample(1004, 6000));
    assert(!stable.sample(0, 6100));
}
