#pragma once
#include <climits>
#include <cstdint>
#include <cstring>

namespace ace {
// A positive result is a Spoolman ID, zero delegates to the existing tag
// reader, and -1 means an incomplete read or an invalid compact ACE record.
template<typename ReadPage>
int compactSpoolId(unsigned userBytes, ReadPage readPage) {
    if (userBytes != 144) return 0;
    const uint8_t magic[] = {0x7b, 0x00, 0x65, 0x00};
    uint8_t header[4];
    if (!readPage(4, header)) return -1;
    if (memcmp(header, magic, sizeof(magic)) != 0) return 0;
    uint8_t field[20];
    for (unsigned page = 35; page <= 39; ++page) {
        if (!readPage(page, field + 4 * (page - 35))) return -1;
    }
    int id = 0;
    bool padding = false;
    for (uint8_t ch : field) {
        if (ch == 0) { padding = true; continue; }
        if (padding || ch < '0' || ch > '9') return -1;
        int digit = ch - '0';
        if (id > (INT_MAX - digit) / 10) return -1;
        id = 10 * id + digit;
    }
    return id > 0 ? id : -1;
}
}
