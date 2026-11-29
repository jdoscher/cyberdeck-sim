"""Standard-library tests: python3 -m unittest discover -s tests"""
from __future__ import annotations

import io
import json
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from simlib import deckfile, export3mf, stl  # noqa: E402
from simlib.parts import Library  # noqa: E402
from simlib.server import App, serve  # noqa: E402

CUBE_ASCII = b"""solid cube
""" + b"".join(
    b"facet normal 0 0 0\n outer loop\n" + b"".join(b"  vertex %g %g %g\n" % v for v in tri) + b" endloop\nendfacet\n"
    for tri in [
        ((0, 0, 0), (0, 10, 0), (10, 10, 0)), ((0, 0, 0), (10, 10, 0), (10, 0, 0)),
        ((0, 0, 10), (10, 0, 10), (10, 10, 10)), ((0, 0, 10), (10, 10, 10), (0, 10, 10)),
        ((0, 0, 0), (10, 0, 0), (10, 0, 10)), ((0, 0, 0), (10, 0, 10), (0, 0, 10)),
        ((10, 0, 0), (10, 10, 0), (10, 10, 10)), ((10, 0, 0), (10, 10, 10), (10, 0, 10)),
        ((10, 10, 0), (0, 10, 0), (0, 10, 10)), ((10, 10, 0), (0, 10, 10), (10, 10, 10)),
        ((0, 10, 0), (0, 0, 0), (0, 0, 10)), ((0, 10, 0), (0, 0, 10), (0, 10, 10)),
    ]) + b"endsolid cube\n"


class STLTests(unittest.TestCase):
    def test_ascii_binary_roundtrip(self):
        tris = stl.parse_stl(CUBE_ASCII)
        self.assertEqual(len(tris), 12 * 9)
        s = stl.stats(tris)
        self.assertAlmostEqual(s["volume_mm3"], 1000, places=3)
        self.assertAlmostEqual(s["area_mm2"], 600, places=3)
        back = stl.parse_stl(stl.write_binary_stl(tris))
        self.assertEqual(list(back), list(tris))

    def test_transform_and_mirror(self):
        tris = stl.parse_stl(CUBE_ASCII)
        m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1]  # column-major translate
        s = stl.stats(stl.transform(tris, m))
        self.assertEqual(s["bbox_min"], [5, 6, 7])
        mirror = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        mt = stl.transform(tris, mirror)
        # signed volume stays positive after the winding fix
        vol = 0.0
        for i in range(0, len(mt), 9):
            x0, y0, z0, x1, y1, z1, x2, y2, z2 = mt[i:i + 9]
            vol += (x0 * (y1 * z2 - z1 * y2) - y0 * (x1 * z2 - z1 * x2) + z0 * (x1 * y2 - y1 * x2)) / 6
        self.assertGreater(vol, 0)

    def test_rejects_garbage(self):
        with self.assertRaises(stl.STLError):
            stl.parse_stl(b"hello")

    def test_3mf(self):
        data = export3mf.build_3mf([("cube", stl.parse_stl(CUBE_ASCII))])
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            model = z.read("3D/3dmodel.model").decode()
        self.assertEqual(model.count("<vertex "), 8)
        self.assertEqual(model.count("<triangle "), 12)


class LibraryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.lib = Library(self.tmp / "parts")

    def tearDown(self):
        shutil.rmtree(self.tmp)

    def test_import_recentre_and_units(self):
        p = self.lib.import_stl(CUBE_ASCII, "My Cube", units="in")
        self.assertEqual(p["id"], "user/my-cube")
        self.assertEqual(p["stats"]["size"], [254, 254, 254])
        self.assertEqual(p["stats"]["bbox_min"], [-127, -127, 0])
        p2 = self.lib.import_stl(CUBE_ASCII, "My Cube", recenter=False)
        self.assertEqual(p2["id"], "user/my-cube-2")
        self.assertEqual(p2["stats"]["bbox_min"], [0, 0, 0])

    def test_reimport_replaces_and_keeps_user_data(self):
        p = self.lib.import_stl(CUBE_ASCII, "Box", source="kit", recenter=False)
        self.lib.update_meta(p["id"], {"power": {"idle_w": 4, "typ_w": 5, "peak_w": 6, "volts": 12}})
        p2 = self.lib.import_stl(CUBE_ASCII, "Box", source="kit", units="cm", recenter=False, replace=True)
        self.assertEqual(p2["id"], p["id"])
        self.assertEqual(p2["stats"]["size"], [100, 100, 100])
        self.assertEqual(p2["power"]["typ_w"], 5)
        p3 = self.lib.import_stl(CUBE_ASCII, "Box", source="kit")
        self.assertEqual(p3["id"], "kit/box-2")

    def test_builtin_readonly_and_bad_ids(self):
        with self.assertRaises(PermissionError):
            self.lib.update_meta("builtin/x", {"name": "y"})
        for bad in ("../etc", "user/../../x", "a/b/c", "USER/x"):
            with self.assertRaises(KeyError):
                self.lib.part_dir(bad)

    def test_deck_roundtrip_installs_parts(self):
        p = self.lib.import_stl(CUBE_ASCII, "Cube", meta={"power": {"idle_w": 1, "typ_w": 2, "peak_w": 3, "volts": 5}})
        deck = {"name": "t", "instances": [{"uid": 1, "part": p["id"], "name": "Cube", "parent": None,
                                            "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], "mate": None}]}
        data = deckfile.build_deck(self.lib, deck)
        # Same library: identical part is reused, not duplicated.
        opened = deckfile.open_deck(self.lib, data)
        self.assertEqual(opened["instances"][0]["part"], p["id"])
        # Fresh library: the part is installed from the deck.
        other = Library(self.tmp / "other")
        opened2 = deckfile.open_deck(other, data)
        pid = opened2["instances"][0]["part"]
        self.assertTrue(other.exists(pid))
        self.assertEqual(other.meta(pid)["power"]["typ_w"], 2)
        self.assertEqual(opened2["missing_parts"], [])

    def test_deck_name_validation(self):
        for bad in ("", "../x", "a/b", ".hidden"):
            with self.assertRaises(ValueError):
                deckfile.safe_name(bad)
        self.assertEqual(deckfile.safe_name("My Deck (v2).deck"), "My Deck (v2)")


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp())
        # No built-ins in the data dir: they must still come from the app folder (--data DIR).
        cls.httpd = serve(App(ROOT, cls.tmp), "127.0.0.1", 18787)
        cls.base = f"http://127.0.0.1:{cls.httpd.server_address[1]}"
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        shutil.rmtree(cls.tmp)

    def req(self, path, body=None):
        r = urllib.request.Request(self.base + path, data=body, method="POST" if body is not None else "GET")
        with urllib.request.urlopen(r) as resp:
            return resp.status, resp.read()

    def test_flow(self):
        st, body = self.req("/")
        self.assertIn(b"CYBERDECK", body)
        st, body = self.req("/api/parts")
        parts = json.loads(body)
        self.assertTrue(any(p["id"] == "builtin/pi5" for p in parts))
        st, body = self.req("/api/parts/import?name=Test%20Cube&units=mm", CUBE_ASCII)
        part = json.loads(body)
        self.assertEqual(part["id"], "user/test-cube")
        st, body = self.req(f"/parts/{part['id']}/part.stl")
        self.assertEqual(len(body), 84 + 12 * 50)
        ident = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        deck = {"instances": [{"uid": 1, "part": "builtin/pi5", "name": "Pi", "parent": None, "matrix": ident, "mate": None},
                              {"uid": 2, "part": part["id"], "name": "Cube", "parent": None, "matrix": ident, "mate": None}]}
        st, body = self.req("/api/decks/save", json.dumps({"name": "flow", "deck": deck}).encode())
        self.assertEqual(json.loads(body)["name"], "flow")
        st, body = self.req("/api/decks/flow.deck?open=1")
        self.assertEqual(len(json.loads(body)["instances"]), 2)
        inst = [{"part": "builtin/pi5", "matrix": ident}, {"part": part["id"], "matrix": ident}]
        st, body = self.req("/api/export?format=3mf", json.dumps({"instances": inst}).encode())
        self.assertEqual(body[:2], b"PK")
        st, body = self.req("/api/export?format=stl", json.dumps({"instances": inst}).encode())
        self.assertGreater(len(body), 84)

    def test_errors(self):
        for path, body, code in (("/api/parts/builtin/pi5/meta", b"{}", 403),
                                 ("/api/parts/import?name=x", b"junk", 400),
                                 ("/api/decks/save", json.dumps({"name": "../x", "deck": {"instances": []}}).encode(), 400)):
            with self.assertRaises(urllib.error.HTTPError) as cm:
                self.req(path, body)
            self.assertEqual(cm.exception.code, code, path)
        r = urllib.request.Request(self.base + "/api/decks/save", data=b"{}", method="POST",
                                   headers={"Origin": "https://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(r)
        self.assertEqual(cm.exception.code, 403)
        with self.assertRaises(urllib.error.HTTPError) as cm:
            self.req("/parts/../simlib/server.py")
        self.assertEqual(cm.exception.code, 404)


class SolidCraftTests(unittest.TestCase):
    """The .sc path needs SolidCraft; set CYBERDECK_TEST_SC=/path/to/design.sc to run the live test."""

    def test_missing_cli_is_501(self):
        import os
        from simlib import solidcraft
        old = os.environ.get("CYBERDECK_SOLIDCRAFT")
        os.environ["CYBERDECK_SOLIDCRAFT"] = "/nonexistent/solidcraft-cli"
        try:
            self.assertIsNone(solidcraft.find_cli())
            tmp = Path(tempfile.mkdtemp())
            buf = io.BytesIO()
            with zipfile.ZipFile(buf, "w") as z:
                z.writestr("document.json", "{}")
            with self.assertRaises(solidcraft.SolidCraftMissing):
                solidcraft.SCImporter(tmp).inspect(buf.getvalue())
            with self.assertRaises(ValueError):
                solidcraft.SCImporter(tmp).inspect(b"not a zip")
            shutil.rmtree(tmp)
        finally:
            if old is None:
                os.environ.pop("CYBERDECK_SOLIDCRAFT", None)
            else:
                os.environ["CYBERDECK_SOLIDCRAFT"] = old

    def test_live_sc_import(self):
        import os
        from simlib import solidcraft
        path = os.environ.get("CYBERDECK_TEST_SC")
        if not path or not solidcraft.find_cli():
            self.skipTest("set CYBERDECK_TEST_SC and install SolidCraft to run")
        tmp = Path(tempfile.mkdtemp())
        try:
            imp = solidcraft.SCImporter(tmp / "cache")
            info = imp.inspect(Path(path).read_bytes(), Path(path).name)
            self.assertTrue(info["bodies"])
            names = [b["name"] for b in info["bodies"] if b["closed"]][:2]
            out, _warnings = imp.export(info["token"], names)
            self.assertEqual([n for n, _, _ in out], names)
            lib = Library(tmp / "parts")
            for n, data, b in out:
                p = lib.import_stl(data, n, source="sc-test", recenter=False)
                size = p["stats"]["size"]
                for got, want in zip(size, b["size"]):
                    self.assertAlmostEqual(got, want, delta=max(0.5, want * 0.01))
        finally:
            shutil.rmtree(tmp)


if __name__ == "__main__":
    unittest.main()
