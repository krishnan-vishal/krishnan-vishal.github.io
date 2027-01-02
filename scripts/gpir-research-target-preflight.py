#!/usr/bin/env python3
"""Read-only GPIR Supabase project and research-draft state verification."""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

GPIR_CONFIG = {
    'project_ref': 'qlnvhfapctcpzqyuhhth',
    'intake_run_start': '2027-01-02T14:42:00Z',
    'intake_run_end': '2027-01-02T14:47:00Z',
    'migration_version': '20270102140000',
}

BASELINE_QUERY = """
select json_build_object(
  'database', current_database(),
  'serverVersion', current_setting('server_version'),
  'vectorExtension', (
    select json_build_object('schema', n.nspname, 'version', e.extversion)
    from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'vector'
  ),
  'draftsTable', pg_catalog.to_regclass('public.gpir_research_drafts') is not null,
  'chunksTable', pg_catalog.to_regclass('public.gpir_research_draft_chunks') is not null,
  'persistFunction', exists(
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'gpir_persist_research_draft'
  ),
  'hybridFunction', exists(
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'gpir_hybrid_research_drafts'
  ),
  'migrationLedger', pg_catalog.to_regclass('supabase_migrations.schema_migrations') is not null
) as state
"""

LEDGER_QUERY = """
select exists(
  select 1 from supabase_migrations.schema_migrations
  where version = '{migration_version}'
) as applied
""".format(migration_version=GPIR_CONFIG['migration_version'])

DRAFT_COUNTS_QUERY = """
select json_build_object(
  'draftRows', (select count(*) from public.gpir_research_drafts),
  'chunkRows', (select count(*) from public.gpir_research_draft_chunks),
  'draftsWithoutChunks', (
    select count(*) from public.gpir_research_drafts d
    where not exists (
      select 1 from public.gpir_research_draft_chunks c
      where c.content_hash = d.content_hash
    )
  ),
  'incompleteCitations', (
    select count(*) from public.gpir_research_drafts d
    where coalesce(to_jsonb(d)->>'citation_complete', 'false') <> 'true'
      or coalesce(to_jsonb(d)->>'source_title', '') = ''
      or coalesce(to_jsonb(d)->>'source_url', '') = ''
      or coalesce(to_jsonb(d)->>'publication_date', '') = ''
  ),
  'missingDocumentVectors', (
    select count(*) from public.gpir_research_drafts d
    where to_jsonb(d)->>'embedding' is null
  ),
  'missingChunkVectors', (
    select count(*) from public.gpir_research_draft_chunks c
    where to_jsonb(c)->>'embedding' is null
  ),
  'intakeWindowDraftRows', (
    select count(*) from public.gpir_research_drafts
    where created_at >= timestamptz '{intake_run_start}'
      and created_at < timestamptz '{intake_run_end}'
  ),
  'intakeWindowChunkRows', (
    select count(*) from public.gpir_research_draft_chunks c
    join public.gpir_research_drafts d using (content_hash)
    where d.created_at >= timestamptz '{intake_run_start}'
      and d.created_at < timestamptz '{intake_run_end}'
  )
) as state
""".format(intake_run_start=GPIR_CONFIG['intake_run_start'],
           intake_run_end=GPIR_CONFIG['intake_run_end'])


def decode_rows(payload):
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ('result', 'data', 'rows'):
            if isinstance(payload.get(key), list):
                return payload[key]
        if payload.get('error'):
            raise ValueError('SUPABASE_QUERY_REJECTED')
    raise ValueError('SUPABASE_QUERY_RESPONSE_INVALID')


def decode_state(value):
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, dict):
        raise ValueError('SUPABASE_QUERY_STATE_INVALID')
    return value


def query_database(token, query, open_url=urllib.request.urlopen):
    if not query.lstrip().lower().startswith('select'):
        raise ValueError('READ_ONLY_QUERY_REQUIRED')
    request = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{GPIR_CONFIG['project_ref']}/database/query",
        data=json.dumps({'query': query}).encode('utf-8'),
        headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'},
        method='POST')
    try:
        with open_url(request, timeout=30) as response:
            return decode_rows(json.loads(response.read().decode('utf-8')))
    except urllib.error.HTTPError as error:
        raise ValueError(f'SUPABASE_QUERY_HTTP_{error.code}') from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise ValueError('SUPABASE_QUERY_UNAVAILABLE') from None
    except json.JSONDecodeError:
        raise ValueError('SUPABASE_QUERY_RESPONSE_INVALID') from None


def verify_target(supabase_url, access_token, open_url=urllib.request.urlopen):
    parsed = urllib.parse.urlsplit(supabase_url)
    host = (parsed.hostname or '').lower()
    expected_host = f"{GPIR_CONFIG['project_ref']}.supabase.co"
    if not supabase_url:
        return {'status': 'INTAKE_TARGET_URL_UNAVAILABLE',
                'expectedProjectRef': GPIR_CONFIG['project_ref']}
    if parsed.scheme != 'https' or host != expected_host or parsed.username or \
            parsed.password or parsed.port or parsed.path not in ('', '/') or \
            parsed.query or parsed.fragment:
        return {
            'status': 'TARGET_MISMATCH',
            'expectedProjectRef': GPIR_CONFIG['project_ref'],
            'actualProjectRef': host.removesuffix('.supabase.co') if host.endswith('.supabase.co') else None,
        }
    if not access_token:
        return {'status': 'ACCESS_TOKEN_UNAVAILABLE', 'projectRef': GPIR_CONFIG['project_ref']}

    baseline_rows = query_database(access_token, BASELINE_QUERY, open_url)
    if len(baseline_rows) != 1:
        raise ValueError('SUPABASE_QUERY_RESPONSE_INVALID')
    state = decode_state(baseline_rows[0].get('state'))
    report = {
        'status': 'READ_ONLY_VERIFIED',
        'projectRef': GPIR_CONFIG['project_ref'],
        'database': state.get('database'),
        'serverVersion': state.get('serverVersion'),
        'vectorExtension': state.get('vectorExtension'),
        'draftsTable': state.get('draftsTable'),
        'chunksTable': state.get('chunksTable'),
        'persistFunction': state.get('persistFunction'),
        'hybridFunction': state.get('hybridFunction'),
        'schemaApplied': bool(state.get('vectorExtension') and state.get('draftsTable') and
                              state.get('chunksTable') and state.get('persistFunction') and
                              state.get('hybridFunction')),
        'migrationLedgerAvailable': state.get('migrationLedger'),
        'migrationApplied': None,
        'migrationState': None,
        'draftCounts': None,
        'partialWriteAttribution': 'Creation-time window only; the earlier intake did not persist its run ID.',
    }
    if state.get('migrationLedger'):
        rows = query_database(access_token, LEDGER_QUERY, open_url)
        if len(rows) != 1:
            raise ValueError('SUPABASE_QUERY_RESPONSE_INVALID')
        report['migrationApplied'] = bool(rows[0].get('applied'))
    if report['migrationApplied']:
        report['migrationState'] = 'RECORDED_AND_SCHEMA_PRESENT' if report['schemaApplied'] \
            else 'RECORDED_BUT_SCHEMA_INCOMPLETE'
    elif report['schemaApplied']:
        report['migrationState'] = 'SCHEMA_PRESENT_BUT_NOT_RECORDED' \
            if state.get('migrationLedger') else 'SCHEMA_PRESENT_LEDGER_UNAVAILABLE'
    else:
        report['migrationState'] = 'NOT_APPLIED_OR_INCOMPLETE'
    if state.get('draftsTable') and state.get('chunksTable'):
        rows = query_database(access_token, DRAFT_COUNTS_QUERY, open_url)
        if len(rows) != 1:
            raise ValueError('SUPABASE_QUERY_RESPONSE_INVALID')
        report['draftCounts'] = decode_state(rows[0].get('state'))
    return report


if __name__ == '__main__':
    try:
        result = verify_target(os.environ.get('SUPABASE_URL', ''),
                               os.environ.get('GPIR_SUPABASE_DEPLOY_TOKEN', ''))
    except ValueError as error:
        print(json.dumps({'status': str(error), 'projectRef': GPIR_CONFIG['project_ref']}))
        sys.exit(1)
    print(json.dumps(result, sort_keys=True))
    if result['status'] != 'READ_ONLY_VERIFIED':
        sys.exit(1)
