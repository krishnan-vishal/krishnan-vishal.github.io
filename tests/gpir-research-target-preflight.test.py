import importlib.util
import json
import pathlib
import unittest

path = pathlib.Path(__file__).resolve().parents[1] / 'scripts/gpir-research-target-preflight.py'
spec = importlib.util.spec_from_file_location('preflight', path)
preflight = importlib.util.module_from_spec(spec)
spec.loader.exec_module(preflight)


class Response:
    def __init__(self, value):
        self.value = value

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return json.dumps(self.value).encode()


class TestReadOnlyPreflight(unittest.TestCase):
    def test_reads_project_and_counts_without_returning_content(self):
        calls = []
        results = [
            [{'state': {'database': 'postgres', 'serverVersion': '17',
                        'vectorExtension': {'schema': 'extensions', 'version': '0.8.0'},
                        'draftsTable': True, 'chunksTable': True,
                        'persistFunction': True, 'hybridFunction': True,
                        'migrationLedger': True}}],
            [{'applied': False}],
            [{'state': {'draftRows': 3, 'chunkRows': 4, 'draftsWithoutChunks': 1,
                        'incompleteCitations': 2, 'missingDocumentVectors': 0,
                        'missingChunkVectors': 0, 'intakeWindowDraftRows': 1,
                        'intakeWindowChunkRows': 0}}]
        ]

        def fake_open(request, timeout):
            query = json.loads(request.data)['query']
            calls.append((request, query))
            return Response(results[len(calls) - 1])

        result = preflight.verify_target(
            'https://qlnvhfapctcpzqyuhhth.supabase.co',
            'fixture-token-not-logged', fake_open)
        self.assertEqual(result['status'], 'READ_ONLY_VERIFIED')
        self.assertEqual(result['vectorExtension']['schema'], 'extensions')
        self.assertFalse(result['migrationApplied'])
        self.assertTrue(result['schemaApplied'])
        self.assertEqual(result['migrationState'], 'SCHEMA_PRESENT_BUT_NOT_RECORDED')
        self.assertEqual(result['draftCounts']['draftsWithoutChunks'], 1)
        self.assertEqual(len(calls), 3)
        self.assertTrue(all(query.lstrip().lower().startswith('select') for _, query in calls))
        self.assertNotIn('fixture-token-not-logged', repr(result))
        self.assertNotRegex(calls[-1][1].lower(), r'\bselect\s+content\b')

    def test_reports_schema_application_separately_from_migration_ledger(self):
        state = {'database': 'postgres', 'serverVersion': '17',
                 'vectorExtension': {'schema': 'extensions', 'version': '0.8.0'},
                 'draftsTable': True, 'chunksTable': True,
                 'persistFunction': True, 'hybridFunction': True,
                 'migrationLedger': False}

        def fake_open(request, timeout):
            return Response([{'state': state}])

        result = preflight.verify_target(
            'https://qlnvhfapctcpzqyuhhth.supabase.co',
            'fixture-token-not-logged', fake_open)
        self.assertTrue(result['schemaApplied'])
        self.assertIsNone(result['migrationApplied'])
        self.assertEqual(result['migrationState'], 'SCHEMA_PRESENT_LEDGER_UNAVAILABLE')

    def test_refuses_unexpected_project_before_querying(self):
        calls = []
        result = preflight.verify_target(
            'https://unexpected.supabase.co', 'fixture-token',
            lambda *args, **kwargs: calls.append(args))
        self.assertEqual(result['status'], 'TARGET_MISMATCH')
        self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
