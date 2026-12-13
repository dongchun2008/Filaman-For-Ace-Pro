#pragma once
#include <stdint.h>
class AsyncWebServer;
void setupOriginalSpools(AsyncWebServer& server);
void observeOriginalTag(const uint8_t* uid, uint8_t length);
