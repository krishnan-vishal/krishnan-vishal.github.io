import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("extractor", ROOT / "scripts/gpir-native-project-extract.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
ENTRY = "supabase/functions/gpir-fixture/index.ts"
ASSET = "assets/js/announcement-lifecycle.js"
FILES = {ENTRY: b"import '../../../assets/js/announcement-lifecycle.js';\n", ASSET: b"export const text = 'fixture';\n"}
MANIFEST = {"entrypoint": ENTRY, "files": {k: hashlib.sha256(v).hexdigest() for k,v in FILES.items()}}
PREFIX = "/tmp/user_fn_fixture_abcdef-1234_42/source/"
CTYPE = "multipart/form-data; boundary=fixture-boundary"

def multipart(files, entry=ENTRY, metadata=True):
    parts = []
    if metadata:
        parts.append(b'Content-Disposition: form-data; name="metadata"\r\n\r\n' + json.dumps({"entrypoint_path": entry}).encode())
    for path, value in files:
        parts.append(b'Content-Disposition: form-data; name="file"; filename="fixture"\r\nSupabase-Path: '+path.encode()+b'\r\nContent-Type: application/octet-stream\r\n\r\n'+value)
    return b"".join(b"--fixture-boundary\r\n"+p+b"\r\n" for p in parts)+b"--fixture-boundary--\r\n"

class Cases(unittest.TestCase):
    def check(self, files, entry=ENTRY, metadata=True, remote=None, error=None):
        with tempfile.TemporaryDirectory() as root:
            path = Path(root)
            if error:
                with self.assertRaises(module.Rejected) as res:
                    module.extract(CTYPE, multipart(files, entry, metadata), MANIFEST, path, remote)
                self.assertEqual(str(res.exception), error)
                self.assertEqual(list(path.iterdir()), [])
            else:
                module.extract(CTYPE, multipart(files, entry, metadata), MANIFEST, path, remote)
                self.assertEqual({str(p.relative_to(path)):p.read_bytes() for p in path.rglob("*") if p.is_file()}, FILES)

    def test_root_relative(self):
        self.check(list(FILES.items()))
    def test_absolute_exact_root(self):
        self.check([(PREFIX+p,b) for p,b in FILES.items()], "file://"+PREFIX+ENTRY)
    def test_remote_metadata(self):
        self.check(list(FILES.items()), metadata=False, remote={"entrypoint_path": "file://"+PREFIX+ENTRY})
    def test_unknown(self):
        self.check(list(FILES.items()) + [("assets/js/unapproved.js", b"")], error="PATH_MANIFEST")
    def test_bad_hash(self):
        self.check([(ENTRY,b"changed"),(ASSET,FILES[ASSET])], error="SOURCE_DIGEST")
    def test_missing(self):
        self.check([(ENTRY,FILES[ENTRY])], error="INCOMPLETE_MANIFEST")
    def test_duplicate(self):
        self.check(list(FILES.items()) + [(ENTRY,FILES[ENTRY])], error="PATH_MANIFEST")
    def test_traversal(self):
        self.check(list(FILES.items())+[("assets/js/../escape",b"")], error="PATH")
    def test_different_absolute_root(self):
        self.check([("/tmp/other/"+p,b) for p,b in FILES.items()], PREFIX+ENTRY, error="PATH_ROOT")
    def test_wrong_entrypoint(self):
        self.check(list(FILES.items()), "/outside/"+ENTRY, error="ENTRYPOINT_ROOT")
    def test_symlink_parent(self):
        with tempfile.TemporaryDirectory() as base, tempfile.TemporaryDirectory() as outside:
            (Path(base)/"assets").symlink_to(outside, target_is_directory=True)
            with self.assertRaisesRegex(module.Rejected, "DESTINATION"):
                module.extract(CTYPE, multipart(list(FILES.items())), MANIFEST, base)
            self.assertEqual(list(Path(outside).iterdir()), [])
            self.assertFalse((Path(base)/"supabase").exists())
    def test_production_manifest_scope(self):
        manifest=json.loads((ROOT/"scripts/gpir-native-project-bundles.json").read_text())
        self.assertEqual(set(manifest), {"gpir-public-intelligence","gpir-source-directory"})
        for slug, value in manifest.items():
            self.assertEqual(value["entrypoint"],f"supabase/functions/{slug}/index.ts")
            self.assertTrue(all(module.SHARED.fullmatch(p) or p in module.ASSETS for p in value["files"]))
            self.assertTrue(all(len(h)==64 for h in value["files"].values()))

if __name__ == "__main__":
    unittest.main()
