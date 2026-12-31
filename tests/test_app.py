"""Run with:  python -m unittest discover -s tests -v"""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import exports  # noqa: E402
import library  # noqa: E402
from app import create_app, safe_name  # noqa: E402


MODEL = {
    "meta": {"name": "Demo", "date": "2026-01-01 10:00", "board": {"type": "perf", "label": "Perfboard", "cols": 10, "rows": 8}},
    "parts": [
        {"ref": "R1", "name": "Resistor", "category": "Passive", "kind": "resistor", "value": "10k 5%", "plugged": False,
         "loc": "B2", "pins": [{"n": "1", "loc": "B2", "net": "N$1"}, {"n": "2", "loc": "B6", "net": "N$2"}]},
        {"ref": "U1", "name": "ESP32 DevKit", "category": "ESP32", "kind": "module", "value": "", "plugged": True,
         "loc": "A1", "pins": [{"n": "GND", "loc": "A1", "net": "GND"}]},
        {"ref": "J1", "name": "Pin header", "category": "Connectors", "kind": "header_m", "value": "1x6", "plugged": False,
         "loc": "C1", "pins": []},
    ],
    "wires": [{"kind": "wire", "color": "red", "side": "top", "a": "B6", "b": "D6", "via": ["B8", "D8"], "net": "N$2"},
              {"kind": "solder", "color": "red", "side": "bottom", "a": "B2", "b": "B3", "net": "N$1"}],
    "cuts": ["C4"], "labels": [{"loc": "B2", "text": "SIG"}],
    "nets": [{"name": "GND", "named": False, "pins": ["U1.GND", "J1.1"]}, {"name": "N$1", "named": False, "pins": ["R1.1"]}],
    "checks": [{"level": "warn", "msg": "Example warning"}],
    "svg": {"top": "<svg><script>alert(1)</script><rect onclick=\"x()\"/></svg>", "bottom": ""},
}


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.lib = library.build_library()
        self.parts = self.lib["parts"]

    def test_size_and_coverage(self):
        self.assertGreaterEqual(len(self.parts), 250)
        ids = {p["id"] for p in self.parts}
        for new in ("sn-sharp-gp2y0e02b-ir-distance-i2c", "sn-adafruit-938-1-3in-oled-128x64-i2c-0x3d",
                    "sn-adafruit-6106-bq25185-charger-plus-5v-boost"):
            self.assertIn(new, ids)
        names = " ".join(p["name"] for p in self.parts).lower()
        for needle in ["esp32", "esp8266", "raspberry pi 4", "pico", "arduino uno", "arduino mega", "nano", "bme280",
                       "mpu6050", "hc-sr04", "dht22", "ssd1306", "nrf24", "resistor", "led", "electrolytic",
                       "pin header (male)", "pin socket (female)"]:
            self.assertIn(needle, names, needle)

    def test_ids_unique_and_fields(self):
        ids = [p["id"] for p in self.parts]
        self.assertEqual(len(ids), len(set(ids)))
        for p in self.parts:
            for key in ("id", "name", "cat", "sub", "kind"):
                self.assertIn(key, p, p.get("id"))
            self.assertTrue(p.get("gen") or p.get("pins"), p["id"])

    def test_static_pins_do_not_collide(self):
        for p in self.parts:
            if "pins" in p:
                pos = [(q["x"], q["y"]) for q in p["pins"]]
                self.assertEqual(len(pos), len(set(pos)), p["id"])
                self.assertTrue(all(isinstance(q["n"], str) and q["n"] for q in p["pins"]), p["id"])

    def test_dual_boards_have_pins_on_both_sides(self):
        for p in self.parts:
            if p.get("gen") == "dual":
                self.assertTrue(p["left"] and p["right"], p["id"])

    def test_dip_presets_have_even_pin_counts(self):
        for p in self.parts:
            if p.get("gen") == "dip" and p.get("names"):
                self.assertEqual(len(p["names"]) % 2, 0, p["id"])

    def test_pi_header_is_40_pins(self):
        self.assertEqual(len(library.pi_header_names()), 40)

    def test_library_is_json_serialisable(self):
        json.dumps(self.lib)


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.client = create_app(self.tmp.name).test_client()

    def tearDown(self):
        self.tmp.cleanup()

    def project(self, name="p"):
        return {"name": name, "board": {"type": "perf", "cols": 5, "rows": 5, "cuts": []}, "parts": [], "wires": [], "labels": {}}

    def test_index_and_health(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertTrue(self.client.get("/api/health").get_json()["ok"])

    def test_3d_assets_are_served_as_javascript(self):
        for path in ("/static/js/view3d.js", "/static/vendor/three/three.module.js", "/static/vendor/three/three.core.js",
                     "/static/vendor/three/OrbitControls.js"):
            r = self.client.get(path)
            self.assertEqual(r.status_code, 200, path)
            self.assertIn("javascript", r.headers["Content-Type"], path)
        html = self.client.get("/").get_data(as_text=True)
        self.assertIn('type="importmap"', html)
        self.assertIn("View in 3D", html)

    def test_library_endpoint(self):
        r = self.client.get("/api/library").get_json()
        self.assertGreater(len(r["parts"]), 250)

    def test_project_round_trip(self):
        self.assertEqual(self.client.get("/api/projects").get_json(), [])
        r = self.client.put("/api/projects/My%20board", json=self.project("My board"))
        self.assertEqual(r.status_code, 200)
        lst = self.client.get("/api/projects").get_json()
        self.assertEqual([i["name"] for i in lst], ["My board"])
        self.assertEqual(lst[0]["cols"], 5)
        self.assertEqual(self.client.get("/api/projects/My%20board").get_json()["name"], "My board")
        self.assertEqual(self.client.delete("/api/projects/My%20board").status_code, 200)
        self.assertEqual(self.client.get("/api/projects/My%20board").status_code, 404)

    def test_rejects_non_projects_and_path_tricks(self):
        self.assertEqual(self.client.put("/api/projects/x", json={"hello": 1}).status_code, 400)
        self.assertEqual(self.client.put("/api/projects/x", data="nope").status_code, 400)
        for evil in ("../../etc/passwd", "..\\..\\win.ini", "/abs/path", "a/b"):
            cleaned = safe_name(evil)
            self.assertFalse(set(cleaned) & set("/\\"), cleaned)
        self.assertEqual(self.client.put("/api/projects/..", json=self.project()).status_code, 400)
        r = self.client.put("/api/projects/..%2F..%2Fevil", json=self.project())
        self.assertIn(r.status_code, (200, 404))
        self.assertFalse(list(Path(self.tmp.name).parent.glob("evil*")))

    def test_custom_parts(self):
        self.assertEqual(self.client.get("/api/custom").get_json(), [])
        part = {"id": "custom-x", "name": "X", "pins": [{"n": "A", "x": 0, "y": 0}]}
        self.assertEqual(self.client.put("/api/custom", json=[part, {"bad": True}]).get_json()["count"], 1)
        self.assertEqual(self.client.get("/api/custom").get_json()[0]["id"], "custom-x")
        self.assertEqual(self.client.put("/api/custom", json={"not": "a list"}).status_code, 400)

    def test_exports(self):
        r = self.client.post("/api/export/bom", json=MODEL)
        self.assertEqual(r.status_code, 200)
        text = r.get_data(as_text=True)
        self.assertIn("Resistor", text)
        self.assertIn("plug-in", text)
        self.assertIn("Hook-up wire (red)", text)
        r = self.client.post("/api/export/netlist", json=MODEL)
        self.assertIn("U1.GND", r.get_data(as_text=True))
        r = self.client.post("/api/export/guide", json=MODEL)
        html = r.get_data(as_text=True)
        self.assertEqual(r.status_code, 200)
        self.assertIn("Solder guide - Demo", html)
        self.assertIn("C4", html)                      # strip cut listed
        self.assertIn("B6 &rarr; B8 &rarr; D8 &rarr; D6", html)   # bent wire route is spelled out
        self.assertNotIn("<script>alert", html)         # SVG sanitised
        self.assertNotIn("onclick", html)
        self.assertEqual(self.client.post("/api/export/bom", json={"nope": 1}).status_code, 400)

    def test_solder_side_parts_in_guide_and_bom(self):
        m = json.loads(json.dumps(MODEL))
        m["parts"][0]["side"] = "bottom"
        html = self.client.post("/api/export/guide", json=m).get_data(as_text=True)
        self.assertIn("Solder-side components", html)
        csv_text = self.client.post("/api/export/bom", json=m).get_data(as_text=True)
        self.assertIn("mounted on solder side", csv_text)
        plain = self.client.post("/api/export/guide", json=MODEL).get_data(as_text=True)
        self.assertNotIn("Solder-side components", plain)


class ExportHelperTests(unittest.TestCase):
    def test_low_profile_first(self):
        steps = exports.guide_context(MODEL)["steps"]
        titles = [s["title"] for s in steps]
        self.assertLess(titles.index("Resistors and diodes"), titles.index("Modules and boards"))

    def test_bom_groups_identical_parts(self):
        m = json.loads(json.dumps(MODEL))
        m["parts"].append(dict(m["parts"][0], ref="R2"))
        rows = [r for r in exports.bom_rows(m) if r["name"] == "Resistor"]
        self.assertEqual(rows[0]["qty"], 2)
        self.assertEqual(rows[0]["refs"], "R1, R2")


if __name__ == "__main__":
    unittest.main()
