import hashlib
import importlib.util
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("reconstructor", ROOT / "scripts/gpir-native-reconstruct.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
SLUG = "gpir-fixture"
ENTRY = "supabase/functions/gpir-fixture/index.ts"
ASSET = "assets/js/announcement-lifecycle.js"
FILES = {ENTRY:b"import '../../../assets/js/announcement-lifecycle.js';\n", ASSET:b"export const fixture=1;\n"}
S = {"entrypoint":ENTRY,"version":1,"bundle_sha256":"a"*64,"verify_jwt":False,"requires_deploy":True,"files":{p:hashlib.sha256(v).hexdigest() for p,v in FILES.items()}}
REMOTE = {"slug":SLUG,"status":"ACTIVE","version":1,"ezbr_sha256":"a"*64,"verify_jwt":False,"import_map":False}

class Cases(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        self.repo=self.root/"repo"
        self.target=self.root/"target"
        self.repo.mkdir()
        self.target.mkdir()
        for p,b in FILES.items():
            f=self.repo/p
            f.parent.mkdir(parents=True,exist_ok=True)
            f.write_bytes(b)
    def tearDown(self):
        self.temp.cleanup()
    def test_exact_source_and_stage(self):
        m.validate_live(REMOTE,SLUG,S)
        m.stage(m.verified_checkout(self.repo,SLUG,S),self.target)
        self.assertEqual({str(f.relative_to(self.target)):f.read_bytes() for f in self.target.rglob("*") if f.is_file()},FILES)
    def test_modified(self):
        (self.repo/ENTRY).write_text("modified")
        with self.assertRaisesRegex(m.Rejected,"CHECKOUT_DIGEST"):
            m.verified_checkout(self.repo,SLUG,S)
    def test_missing(self):
        (self.repo/ENTRY).unlink()
        with self.assertRaisesRegex(m.Rejected,"CHECKOUT_PATH"):
            m.verified_checkout(self.repo,SLUG,S)
    def test_live_drift(self):
        for changed in [{"version":2},{"ezbr_sha256":"b"*64}]:
            with self.assertRaisesRegex(m.Rejected,"LIVE_DRIFT"):
                m.validate_live({**REMOTE,**changed},SLUG,S)
    def test_config_drift(self):
        for changed in [{"verify_jwt":True},{"import_map":True}]:
            with self.assertRaisesRegex(m.Rejected,"LIVE_CONFIG"):
                m.validate_live({**REMOTE,**changed},SLUG,S)
    def test_symlink(self):
        (self.repo/ENTRY).unlink()
        (self.repo/ENTRY).symlink_to(self.repo/ASSET)
        with self.assertRaisesRegex(m.Rejected,"CHECKOUT_PATH"):
            m.verified_checkout(self.repo,SLUG,S)
    def test_destination_refuses_existing_file(self):
        (self.target/ASSET).parent.mkdir(parents=True)
        (self.target/ASSET).write_bytes(b"existing")
        with self.assertRaisesRegex(m.Rejected,"DESTINATION"):
            m.stage(FILES,self.target)
        self.assertFalse((self.target/ENTRY).exists())
    def test_manifest_targets_and_retained_flag(self):
        specs=m.manifest()
        self.assertEqual(set(specs),{"gpir-public-intelligence","gpir-source-directory","gpir-onetime-webhook","gpir-onetime-create-order","gpir-sep01-owner-command","gpir-reader-summary"})
        self.assertFalse(specs["gpir-source-directory"]["requires_deploy"])
        self.assertTrue(all(s["requires_deploy"] for k,s in specs.items() if k!="gpir-source-directory"))
        release=(ROOT/"scripts/release-native-gpir-multi-reader.sh").read_text()
        self.assertIn('&& [ ! -f reconstructed-needs-deploy ]',release)
        self.assertLess(release.index('--recheck'),release.index('sql "$root/supabase/release/gpir-mcp-multi-reader.sql"'))
    def test_public_intelligence_stages_ask_synthesis(self):
        slug = "gpir-public-intelligence"
        files = m.verified_checkout(ROOT, slug, m.manifest()[slug])
        synthesis = "supabase/functions/_shared/gpir-ask-synthesis.mjs"
        self.assertIn(synthesis, files)
        m.stage(files, self.target)
        self.assertEqual((self.target / synthesis).read_bytes(), (ROOT / synthesis).read_bytes())
    def test_unsafe_manifest(self):
        s={**S,"files":{**S["files"],"assets/js/../escape":"a"*64}}
        with self.assertRaisesRegex(m.Rejected,"PATH"):
            m.verified_checkout(self.repo,SLUG,s)
if __name__ == "__main__":
    unittest.main()
