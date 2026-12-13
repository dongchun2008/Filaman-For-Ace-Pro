"""Run only against the disposable Spoolman container started by the test workflow."""
import json
from urllib.request import Request, urlopen

BASE = "http://127.0.0.1:17912/api/v1/"


def request(path, method="GET", data=None):
    payload = json.dumps(data).encode() if data is not None else None
    req = Request(BASE + path, data=payload, method=method, headers={"Content-Type": "application/json"})
    with urlopen(req, timeout=10) as response:
        return json.load(response)


assert request("spool") == [], "Test requires a fresh disposable inventory"
request("field/spool/nfc_id", "POST", {"name": "NFC Tag ID", "field_type": "text"})
filament = request("filament", "POST", {"name": "Fixture PLA", "material": "PLA", "density": 1.24, "diameter": 1.75})
marker = json.dumps("00A10BC0")
row = request("spool", "POST", {"filament_id": filament["id"], "spool_weight": 200,
                                  "initial_weight": 850, "used_weight": 0, "extra": {"nfc_id": marker}})
sid = row["id"]
assert row["remaining_weight"] == 850 and row["extra"]["nfc_id"] == marker
rows = request(f"spool?allow_archived=true&sort=id:asc&limit=32&filament.id={filament['id']}&offset=0")
assert [r["id"] for r in rows if r["extra"].get("nfc_id") == marker] == [sid]
for _ in range(2):
    row = request(f"spool/{sid}/measure", "PUT", {"weight": 900})
    assert row["id"] == sid and row["remaining_weight"] == 700
assert len(request("spool")) == 1
old = request("spool", "POST", {"filament_id": filament["id"], "initial_weight": 1000})
request(f"spool/{old['id']}", "PATCH", {"spool_weight": 185})
result = request(f"spool/{old['id']}/measure", "PUT", {"weight": 785})
assert result["remaining_weight"] == 600 and len(request("spool")) == 2
print("Spoolman create, recovery lookup, repeat gross measurement and existing-spool tare passed")
