import importlib.util
import pathlib
import tempfile
import unittest
import zipfile
import os
import json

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
            self.assertEqual(result['visibility'],'DRAFT_ONLY_LOCAL')
            self.assertGreaterEqual(len(result['chunks']),1)
            self.assertEqual(result['chunks'][0]['chunk_id'],
                intake.prepare(file,'2026-12-20')['chunks'][0]['chunk_id'])
    def test_batch_is_bounded_deduplicated_and_never_publishes(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)/'input'
            drafts=pathlib.Path(directory)/'drafts'
            root.mkdir()
            first=root/'one.txt'
            first.write_text('Approved-source text is still unverified evidence.')
            (root/'one.txt.metadata.json').write_text(json.dumps({
                'source_url':'https://authority.example/research',
                'publication_date':'2026-12-20'
            }))
            second=root/'two.txt'
            second.write_bytes(first.read_bytes())
            (root/'unsupported.pdf').write_bytes(b'%PDF')
            receipt=intake.process_batch(root,drafts,pathlib.Path(directory)/'receipt.json',
                workflow_run_id='run-fixture',commit_sha='a'*40)
            self.assertEqual(receipt['mode'],'draft_only')
            self.assertEqual(receipt['workflowRunId'],'run-fixture')
            self.assertEqual(receipt['commitSha'],'a'*40)
            self.assertEqual(receipt['documentsDiscovered'],3)
            self.assertEqual(receipt['documentsProcessed'],1)
            self.assertEqual(receipt['documentsDeduplicated'],1)
            self.assertEqual(receipt['documentsRejected'],1)
            self.assertEqual(receipt['draftArtifactsWritten'],1)
            self.assertEqual(receipt['documentsPersistedAsDrafts'],0)
            self.assertGreaterEqual(receipt['embeddingsGenerated'],1)
            self.assertEqual(receipt['citationComplete'],1)
            draft=json.loads(next(drafts.glob('*.json')).read_text())
            self.assertEqual(draft['visibility'],'DRAFT_ONLY_LOCAL')
            self.assertNotIn('publication_status',draft)
    def test_online_discovery_is_authority_scoped_and_document_only(self):
        registry = {'registry': [{'id':'fixture','active':True,'sourceTrustStatus':'VERIFIED_OFFICIAL',
                                  'officialDomains':['authority.example'],
                                  'refreshEndpoint':'https://authority.example/feed.xml'}]}
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)
            root.joinpath('trusted.json').write_text(json.dumps(registry))
            original=intake.urllib.request.urlopen
            calls=[]
            class Response:
                def __init__(self, body, url, status=200, content_type='application/rss+xml'):
                    self.body=body
                    self.url=url
                    self.status=status
                    self.headers=type('Headers',(),{'get_content_type':lambda self:content_type})()
                def __enter__(self): return self
                def __exit__(self,*args): return False
                def geturl(self): return self.url
                def read(self,*args): return self.body
            def fake(url, timeout=None, **kwargs):
                request_url=url.full_url if hasattr(url,'full_url') else str(url)
                calls.append(request_url)
                if request_url.endswith('/feed.xml'):
                    body=b'<rss><channel><item><title>Payment research</title><link>https://authority.example/report.pdf</link><pubDate>2027-01-01</pubDate></item><item><title>Unsafe</title><link>https://outside.example/report.pdf</link></item></channel></rss>'
                    return Response(body,request_url)
                if request_url.endswith('/report.pdf'):
                    return Response(b'%PDF-1.7 fixture',request_url)
                raise intake.urllib.error.URLError('unexpected')
            try:
                intake.urllib.request.urlopen=fake
                result=intake.discover_online_documents(root/'input',25,str(root/'trusted.json'))
            finally:
                intake.urllib.request.urlopen=original
            self.assertEqual(len(result),1)
            self.assertEqual(result[0]['sourceUrl'],'https://authority.example/report.pdf')
            self.assertEqual(result[0]['publicationDate'],'2027-01-01')
            self.assertTrue((root/'input'/'report.pdf').is_file())

    def test_document_limit_cannot_be_increased_by_manual_arguments(self):
        with tempfile.TemporaryDirectory() as directory:
            root=pathlib.Path(directory)/'input'
            root.mkdir()
            with self.assertRaisesRegex(ValueError,'DOCUMENT_LIMIT_INVALID'):
                intake.process_batch(root,pathlib.Path(directory)/'drafts',
                    pathlib.Path(directory)/'receipt.json',max_documents=26)
    def test_source_url_rejects_non_https_and_credentials(self):
        for value in ('http://authority.example/report',
                      'https://user:password@authority.example/report',
                      'javascript:alert(1)'):
            with self.assertRaisesRegex(ValueError,'SOURCE_URL_INVALID'):
                intake.normalized_source_url(value)
    def test_hashed_embedding_is_normalized_and_deterministic(self):
        first = intake.hashed_embedding('Payment settlement corridor liquidity')
        second = intake.hashed_embedding('Payment settlement corridor liquidity')
        self.assertEqual(len(first), intake.EMBEDDING_DIMENSIONS)
        self.assertEqual(first, second)
        self.assertAlmostEqual(sum(value * value for value in first), 1.0, places=6)
        self.assertEqual(intake.pgvector_literal(first).count(','), intake.EMBEDDING_DIMENSIONS - 1)
    def test_migration_keeps_drafts_private_and_defines_hybrid_contract(self):
        migration = (pathlib.Path(__file__).resolve().parents[1] /
                     'supabase/migrations/20270102140000_gpir_research_drafts.sql').read_text()
        self.assertIn('create extension if not exists vector', migration)
        self.assertIn('embedding vector(384)', migration)
        self.assertIn("visibility text not null default 'DRAFT_ONLY'", migration)
        self.assertIn('gpir_hybrid_research_drafts', migration)
        self.assertIn('revoke all on public.gpir_research_drafts', migration)
        self.assertIn('grant all on public.gpir_research_drafts, public.gpir_research_draft_chunks to service_role', migration)

if __name__ == '__main__':
    unittest.main()
