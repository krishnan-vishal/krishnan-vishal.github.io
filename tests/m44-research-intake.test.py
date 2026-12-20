import importlib.util
import pathlib
import tempfile
import unittest
import zipfile
import os

path = pathlib.Path(__file__).resolve().parents[1] / 'scripts/m44/research-intake.py'
spec = importlib.util.spec_from_file_location('intake', path)
intake = importlib.util.module_from_spec(spec)
spec.loader.exec_module(intake)

class TestIntake(unittest.TestCase):
    def test_office_source_bytes_and_provenance(self):
        cases = {'.docx':'word/document.xml','.pptx':'ppt/slides/slide1.xml','.xlsx':'xl/sharedStrings.xml'}
        with tempfile.TemporaryDirectory() as directory:
            for suffix, entry in cases.items():
                file = pathlib.Path(directory) / ('document'+suffix)
                with zipfile.ZipFile(file,'w') as archive:
                    archive.writestr(entry,'<doc><t>Payment settlement research</t></doc>')
                result=intake.prepare(file,'2026-09-10')
                self.assertEqual(result['status'],'UNVERIFIED')
                self.assertEqual(result['claimedPeriod'],'2026-Q3')
                self.assertEqual(result['sha256'],intake.hashlib.sha256(file.read_bytes()).hexdigest())
                self.assertEqual(result['evidence'],[{'locator':entry,'text':'Payment settlement research'}])
    def test_reject_untrusted_xml_and_path(self):
        with tempfile.TemporaryDirectory() as directory:
            file=pathlib.Path(directory)/'report.docx'
            for entry, content in [('word/document.xml','<!DOCTYPE doc [<!ENTITY x "bad">]><doc>&x;</doc>'),('../evil','<doc/>')]:
                with zipfile.ZipFile(file,'w') as archive:
                    archive.writestr(entry,content)
                with self.assertRaises(ValueError):
                    intake.prepare(file,'2026-09-10')
    def test_reject_bad_image_and_unknown(self):
        with tempfile.TemporaryDirectory() as directory:
            for suffix in ('.jpeg','.exe','.pdf'):
                file=pathlib.Path(directory)/('report'+suffix)
                file.write_bytes(b'not a real image')
                with self.assertRaises(ValueError):
                    intake.prepare(file,'2026-09-10')
    def test_local_text_returns_unverified_grounded_candidate(self):
        with tempfile.TemporaryDirectory() as directory:
            file=pathlib.Path(directory)/'report.txt'
            file.write_text('Research report. Settlement operations.')
            result=intake.prepare(file,'2026-12-20')
            self.assertEqual(result['claimedPeriod'],'2026-Q4')
            self.assertEqual(result['evidence'][0]['text'],'Research report. Settlement operations.')
            self.assertNotIn('publication_status',result)

if __name__ == '__main__':
    unittest.main()
