"""Bounded draft-only research intake; never authenticates as a Reader or publishes.
Online discovery is restricted to verified official sources. Extracted content and
publication metadata remain unverified evidence until independently reviewed.
"""
import argparse
import datetime
import email.utils
import hashlib
import json
import os
import pathlib
import re
import resource
import subprocess
import tempfile
import time
import html
import unicodedata
import urllib.parse
import urllib.request
import urllib.error
from html.parser import HTMLParser
from urllib.parse import urlsplit, urlunsplit
import xml.etree.ElementTree as ET
import zipfile

MAX_BYTES = 16 * 1024 * 1024
MAX_TEXT = 100_000
MAX_UNPACK = 32 * 1024 * 1024
MAX_PARTS = 40
MAX_DOCUMENTS = 25
CHUNK_SIZE = 1800
CHUNK_OVERLAP = 180
SUPPORTED_SUFFIXES = frozenset(('.docx', '.pptx', '.xlsx', '.jpeg', '.jpg', '.png',
    '.mp4', '.mkv', '.webm', '.m4a', '.mp3', '.wav', '.txt', '.md', '.vtt', '.srt', '.pdf'))
EMBEDDING_DIMENSIONS = 384
DISCOVERY_TIMEOUT_SECONDS = 8
GPIR_CONFIG = {
    'supabase_project_ref': 'qlnvhfapctcpzqyuhhth',
}
SEMANTIC_CONCEPTS = (
    ('global_corridor', r'\b(?:cross[\s-]?border|international|transnational|overseas)\b'),
    ('funds_movement', r'\b(?:remittance|transfer|settlement|clearing|payout|payment|money movement)\b'),
    ('currency_exchange', r'\b(?:fx|foreign exchange|currency exchange|exchange rate)\b'),
    ('liquidity_funding', r'\b(?:liquidity|working capital|cash flow|funding)\b'),
    ('regulatory_obligation', r'\b(?:regulation|regulatory|compliance|licen[cs]e|sanctions|reporting obligation)\b'),
)

def clean(text):
    return re.sub(r'\s+', ' ', text).strip()[:MAX_TEXT]

def hashed_embedding(text):
    """Project deterministic GPIR domain-concept features into the 384-D vector space."""
    vector = [0.0] * EMBEDDING_DIMENSIONS
    normalized = unicodedata.normalize('NFKC', str(text or '')).lower()
    tokens = re.findall(r"[^\W_]{3,}", normalized, flags=re.UNICODE)
    tokens.extend('concept:' + name for name, pattern in SEMANTIC_CONCEPTS
                  if re.search(pattern, normalized))
    for token in tokens[:MAX_TEXT]:
        digest = hashlib.sha256(token.encode('utf-8')).digest()
        dimension = int.from_bytes(digest[:4], 'little') % EMBEDDING_DIMENSIONS
        sign = 1.0 if digest[4] & 1 else -1.0
        vector[dimension] += sign
    magnitude = sum(value * value for value in vector) ** 0.5
    if not magnitude:
        return vector
    return [value / magnitude for value in vector]

def pgvector_literal(vector):
    return '[' + ','.join(format(value, '.8f') for value in vector) + ']'

class ResearchLinkParser(HTMLParser):
    def __init__(self, base_url):
        super().__init__(convert_charrefs=True)
        self.base_url = base_url
        self.links = []
    def handle_starttag(self, tag, attrs):
        if tag.lower() != 'a':
            return
        href = dict(attrs).get('href')
        if href:
            self.links.append((urllib.parse.urljoin(self.base_url, href), ''))

def official_host_allowed(url, domains):
    try:
        host = urllib.parse.urlsplit(url).hostname.lower()
        return any(host == domain.lower().removeprefix('www.') or
                   host.endswith('.' + domain.lower().removeprefix('www.')) for domain in domains)
    except (AttributeError, ValueError):
        return False

def feed_items(raw, content_type, base_url):
    items = []
    if 'json' in content_type.lower() or raw.lstrip().startswith(('{', '[')):
        try:
            payload = json.loads(raw)
            rows = payload if isinstance(payload, list) else (
                payload.get('items') or payload.get('records') or payload.get('results') or [])
            for row in rows:
                if not isinstance(row, dict):
                    continue
                url = row.get('url') or row.get('link') or row.get('guid')
                title = row.get('title') or row.get('headline') or row.get('name')
                date = row.get('pubDate') or row.get('published') or row.get('publicationDate') or row.get('date')
                if url and title:
                    items.append({'title': str(title).strip(), 'url': str(url).strip(),
                                  'publication_date': str(date).strip() if date else None})
        except json.JSONDecodeError:
            pass
        return items
    try:
        root = ET.fromstring(raw)
        for node in root.iter():
            name = node.tag.rsplit('}', 1)[-1].lower()
            if name not in ('item', 'entry'):
                continue
            title = url = date = None
            for child in node.iter():
                child_name = child.tag.rsplit('}', 1)[-1].lower()
                if child_name == 'title' and child.text:
                    title = child.text.strip()
                elif child_name in ('link', 'guid'):
                    if child_name == 'link':
                        url = child.get('href') or child.text
                    else:
                        url = url or child.text
                elif child_name in ('pubdate', 'published', 'updated', 'date') and child.text:
                    date = child.text.strip()
            if title and url:
                items.append({'title': title, 'url': url.strip(),
                              'publication_date': date})
    except ET.ParseError:
        parser = ResearchLinkParser(base_url)
        parser.feed(raw)
        for url, title in parser.links:
            if re.search(r'(?:press|news|release|announcement|report|whitepaper|paper|regulat|payment|settlement)', url, re.I):
                items.append({'title': title or urllib.parse.unquote(url.rsplit('/', 1)[-1]), 'url': url,
                              'publication_date': None})
    return items

def normalized_publication_date(value):
    if not value:
        return None
    try:
        return datetime.datetime.fromisoformat(str(value).strip().replace('Z', '+00:00')).date().isoformat()
    except ValueError:
        try:
            parsed = email.utils.parsedate_to_datetime(str(value).strip())
            if parsed:
                return parsed.date().isoformat()
        except (TypeError, ValueError, OverflowError):
            pass
        match = re.search(r'20\d{2}-\d{2}-\d{2}', str(value))
        if match:
            try:
                return datetime.date.fromisoformat(match.group(0)).isoformat()
            except ValueError:
                return None
    return None

def normalized_source_url(value):
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        if len(value) > 2048:
            raise ValueError('SOURCE_URL_INVALID')
        parsed = urlsplit(value.strip())
        if parsed.scheme.lower() != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.port or parsed.fragment:
            raise ValueError('SOURCE_URL_INVALID')
        return urlunsplit(('https', parsed.netloc.lower(), parsed.path or '/', parsed.query, ''))
    except (ValueError, TypeError):
        raise ValueError('SOURCE_URL_INVALID')

def chunk_text(text, locator):
    text = clean(text)
    if not text:
        return []
    chunks = []
    start = 0
    while start < len(text):
        end = min(start + CHUNK_SIZE, len(text))
        if end < len(text):
            boundary = text.rfind(' ', start, end)
            if boundary > start + CHUNK_SIZE // 2:
                end = boundary
        value = text[start:end].strip()
        if value:
            chunks.append({'locator': locator, 'start': start, 'end': end, 'text': value})
        if end >= len(text):
            break
        start = max(start + 1, end - CHUNK_OVERLAP)
    return chunks

def office_parts(file, suffix):
    patterns = {
        '.docx': r'word/document\.xml',
        '.pptx': r'ppt/slides/slide[1-9][0-9]*\.xml',
        '.xlsx': r'xl/(?:sharedStrings\.xml|worksheets/sheet[1-9][0-9]*\.xml)',
    }
    with zipfile.ZipFile(file) as archive:
        entries = archive.infolist()
        if len(entries) > 1000 or sum(i.file_size for i in entries) > MAX_UNPACK:
            raise ValueError('OFFICE_ARCHIVE_LIMIT')
        if any(i.flag_bits & 1 or i.filename.startswith('/') or '..' in i.filename.split('/') for i in entries):
            raise ValueError('OFFICE_ARCHIVE_UNSAFE')
        selected = [i for i in entries if re.fullmatch(patterns[suffix], i.filename)]
        if not selected or len(selected) > MAX_PARTS or len({i.filename for i in selected}) != len(selected):
            raise ValueError('OFFICE_PART_LIMIT')
        parts = []
        for entry in sorted(selected, key=lambda i: i.filename):
            raw = archive.read(entry)
            if b'\x00' in raw or b'<!DOCTYPE' in raw.upper() or b'<!ENTITY' in raw.upper():
                raise ValueError('OFFICE_XML_UNSAFE')
            root = ET.fromstring(raw)
            # Excel shared strings and numeric values are separate evidence;
            # never imply that indexed cells are literal values or infer tables.
            values = []
            for e in root.iter():
                name = e.tag.rsplit('}',1)[-1]
                if name == 't' and e.text:
                    values.append(e.text)
                elif suffix == '.xlsx' and name == 'c' and e.get('t') not in ('s','str','inlineStr','e','b'):
                    values.extend(v.text for v in e if v.tag.rsplit('}',1)[-1]=='v' and v.text)
            if clean(' '.join(values)):
                parts.append({'locator':entry.filename,'text':clean(' '.join(values))})
        return parts

def limit_child():
    resource.setrlimit(resource.RLIMIT_FSIZE,(MAX_TEXT*4,MAX_TEXT*4))
    resource.setrlimit(resource.RLIMIT_AS,(2*1024**3,2*1024**3))
    resource.setrlimit(resource.RLIMIT_CPU,(25,25))

def run_local(args, destination):
    # No shell, network protocol, inherited tokens, or unlimited child output.
    with open(destination,'wb') as out:
        result = subprocess.run(args, stdout=out, stderr=subprocess.DEVNULL,
            timeout=25, check=False, preexec_fn=limit_child, env={'PATH':os.defpath,'LANG':'C.UTF-8'})
    if result.returncode:
        raise ValueError('LOCAL_EXTRACTION_FAILED')
    if destination.stat().st_size > MAX_TEXT * 4:
        raise ValueError('LOCAL_EXTRACTION_LIMIT')
    return destination.read_text(encoding='utf-8')

def prepare(file, published_date=None, source_url=None, source_title=None):
    file = pathlib.Path(file)
    date = datetime.date.fromisoformat(published_date) if published_date else None
    source_url = normalized_source_url(source_url)
    source_title = clean(re.sub(r'<[^>]*>', ' ', html.unescape(str(source_title or ''))))[:240] or None
    if not file.is_file() or file.stat().st_size > MAX_BYTES:
        raise ValueError('INPUT_FILE_LIMIT')
    data = file.read_bytes()
    if len(data) > MAX_BYTES:
        raise ValueError('INPUT_FILE_LIMIT')
    suffix = file.suffix.lower()
    with tempfile.TemporaryDirectory(prefix='gpir-research-') as tmp:
        local = pathlib.Path(tmp) / ('input' + suffix)
        local.write_bytes(data)
        output = pathlib.Path(tmp) / 'output.txt'
        if suffix in ('.docx','.pptx','.xlsx'):
            parts = office_parts(local,suffix)
            method = 'office-xml'
        elif suffix in ('.jpeg','.jpg','.png'):
            if not (data.startswith(b'\xff\xd8\xff') or data.startswith(b'\x89PNG\r\n\x1a\n')):
                raise ValueError('IMAGE_SIGNATURE_INVALID')
            content=run_local(['tesseract',str(local),'stdout','-l','eng'],output)
            parts=[{'locator':'image:1','text':clean(content)}]
            method='ocr-tesseract-eng'
        elif suffix in ('.mp4','.mkv','.webm','.m4a','.mp3','.wav'):
            # Embedded subtitles only. Never claim speech transcription.
            demuxer={'.mp4':'mov','.m4a':'mov','.mkv':'matroska','.webm':'matroska','.mp3':'mp3','.wav':'wav'}[suffix]
            options=['-enable_drefs','0'] if demuxer=='mov' else []
            content=run_local(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file,pipe',
                '-f',demuxer,*options,'-i',str(local),'-map','0:s:0','-f','webvtt','-'],output)
            parts=[{'locator':'embedded-caption-track:0','text':content[:MAX_TEXT]}]
            method='embedded-captions'
        elif suffix in ('.txt','.md','.vtt','.srt'):
            parts=[{'locator':'text:1','text':clean(data.decode('utf-8'))}]
            method='provided-text'
        elif suffix == '.pdf':
            try:
                content=run_local(['pdftotext','-layout','-nopgbrk','-enc','UTF-8',str(local),'-'],output)
            except FileNotFoundError:
                raise ValueError('LOCAL_EXTRACTION_UNAVAILABLE')
            parts=[{'locator':'pdf:1','text':clean(content)}]
            method='pdftotext-layout'
        else:
            raise ValueError('FORMAT_NOT_SUPPORTED_USE_EXISTING_PDF_LANE')
    parts = [p for p in parts if p['text'].strip()]
    if not parts or sum(len(p['text']) for p in parts)>MAX_TEXT:
        raise ValueError('EVIDENCE_EMPTY_OR_LIMIT')
    content_hash = hashlib.sha256(data).hexdigest()
    document_identity = hashlib.sha256(
        (source_url or 'content:' + content_hash).encode('utf-8')).hexdigest()
    chunks = [chunk for part in parts for chunk in chunk_text(part['text'], part['locator'])]
    for chunk in chunks:
        chunk['chunk_id'] = hashlib.sha256(
            (content_hash + '\n' + chunk['locator'] + '\n' + str(chunk['start']) + '\n' + chunk['text']).encode('utf-8')
        ).hexdigest()
    return {'schema':'gpir.research-candidate.v1','status':'UNVERIFIED',
        'sha256':content_hash,'contentHash':content_hash,'documentIdentity':document_identity,
        'format':suffix[1:],'extractionMethod':method,'sourceUrl':source_url,
        'sourceTitle':source_title,
        'claimedPublicationDate':date.isoformat() if date else None,
        'claimedPeriod':f'{date.year}-Q{(date.month-1)//3+1}' if date else None,
        'citationComplete':bool(source_url and date and source_title),
        'visibility':'DRAFT_ONLY_LOCAL','embeddingStatus':'AVAILABLE_HASHED_384',
        'embeddingModel':'gpir-domain-concepts-v1',
        'evidence':parts,'chunks':chunks,
        'limitations':['Source and publication date are unverified claims','Extraction may omit structure or content',
        'Draft-only local evidence; no database persistence or publication is performed']}

def discover_online_documents(input_dir, max_documents=MAX_DOCUMENTS, registry_path=None):
    if not isinstance(max_documents, int) or max_documents < 1 or max_documents > MAX_DOCUMENTS:
        raise ValueError('DOCUMENT_LIMIT_INVALID')
    root = pathlib.Path(registry_path or pathlib.Path(__file__).resolve().parents[2] / 'assets/data/trusted-sources.json')
    registry = json.loads(root.read_text(encoding='utf-8'))
    sources = registry.get('registry', []) if isinstance(registry, dict) else []
    destination = pathlib.Path(input_dir)
    destination.mkdir(parents=True, exist_ok=True)
    discovered = []
    seen_urls = set()
    for source in sources:
        if len(discovered) >= max_documents:
            break
        if source.get('active') is not True or source.get('sourceTrustStatus') != 'VERIFIED_OFFICIAL':
            continue
        endpoint = source.get('refreshEndpoint')
        domains = source.get('officialDomains', [])
        if not endpoint or not official_host_allowed(endpoint, domains):
            continue
        request = urllib.request.Request(endpoint, headers={
            'User-Agent': 'FINTECHOISIS-GPIR-Draft-Research/1.0',
            'Accept': 'application/rss+xml, application/atom+xml, application/json, text/html, application/xhtml+xml'
        })
        try:
            with urllib.request.urlopen(request, timeout=DISCOVERY_TIMEOUT_SECONDS) as response:
                final_url = response.geturl()
                if not official_host_allowed(final_url, domains):
                    continue
                raw = response.read(MAX_BYTES).decode('utf-8', 'replace')
                content_type = response.headers.get_content_type()
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
            continue
        for item in feed_items(raw, content_type, final_url):
            if len(discovered) >= max_documents:
                break
            url = item['url'].strip()
            parsed = urllib.parse.urlsplit(url)
            if parsed.scheme.lower() != 'https' or not official_host_allowed(url, domains):
                continue
            suffix = pathlib.PurePosixPath(parsed.path).suffix.lower()
            if suffix not in SUPPORTED_SUFFIXES:
                continue
            if url in seen_urls:
                continue
            seen_urls.add(url)
            date = normalized_publication_date(item.get('publication_date'))
            try:
                download = urllib.request.Request(url, headers={'User-Agent': 'FINTECHOISIS-GPIR-Draft-Research/1.0',
                                                               'Accept': '*/*'})
                with urllib.request.urlopen(download, timeout=DISCOVERY_TIMEOUT_SECONDS) as response:
                    final_url = response.geturl()
                    if not official_host_allowed(final_url, domains):
                        continue
                    if response.status != 200:
                        continue
                    body = response.read(MAX_BYTES)
            except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError):
                continue
            if len(body) > MAX_BYTES:
                continue
            name = re.sub(r'[^A-Za-z0-9._-]+', '-', pathlib.PurePosixPath(parsed.path).name).strip('-') or \
                   'research-document' + suffix
            target = destination / name
            if target.exists():
                continue
            target.write_bytes(body)
            sidecar = pathlib.Path(str(target) + '.metadata.json')
            sidecar.write_text(json.dumps({'publication_date': date, 'source_url': final_url,
                                           'source_title': clean(item.get('title', ''))[:240]},
                                          ensure_ascii=False), encoding='utf-8')
            discovered.append({'sourceUrl': final_url, 'publicationDate': date,
                               'sourceTitle': clean(item.get('title', ''))[:240],
                               'document': target.name, 'sourceId': source.get('id')})
    return discovered

def load_sidecar(file):
    sidecar = pathlib.Path(str(file) + '.metadata.json')
    if not sidecar.is_file():
        sidecar = file.with_suffix('.metadata.json')
    if not sidecar.is_file():
        return {}
    if sidecar.is_symlink():
        raise ValueError('METADATA_UNSAFE')
    if sidecar.stat().st_size > 64 * 1024:
        raise ValueError('METADATA_LIMIT')
    value = json.loads(sidecar.read_text(encoding='utf-8'))
    if not isinstance(value, dict):
        raise ValueError('METADATA_INVALID')
    return value

def atomic_json(path, value):
    path = pathlib.Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.tmp')
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    os.replace(temp, path)

def persist_draft_candidate(candidate, supabase_url, service_role_key, workflow_run_id=None,
                             commit_sha=None, timeout_seconds=15):
    if not supabase_url or not service_role_key:
        raise ValueError('SUPABASE_DRAFT_BINDING_UNAVAILABLE')
    if not candidate.get('citationComplete') or not candidate.get('sourceUrl') or \
            not candidate.get('claimedPublicationDate') or not candidate.get('sourceTitle'):
        raise ValueError('CITATION_INCOMPLETE')
    base = supabase_url.rstrip('/')
    target = urllib.parse.urlsplit(base)
    if target.scheme != 'https' or target.hostname != \
            f"{GPIR_CONFIG['supabase_project_ref']}.supabase.co" or target.username or \
            target.password or target.port or target.path or target.query or target.fragment:
        raise ValueError('SUPABASE_TARGET_MISMATCH')
    content = '\n'.join(part['text'] for part in candidate['evidence'])
    vectors = [hashed_embedding(chunk['text']) for chunk in candidate['chunks']]
    document_embedding = hashed_embedding(content)
    draft = {
        'content_hash': candidate['contentHash'],
        'document_identity': candidate['documentIdentity'],
        'source_title': candidate['sourceTitle'],
        'source_url': candidate['sourceUrl'],
        'publication_date': candidate['claimedPublicationDate'],
        'format': candidate['format'],
        'extraction_method': candidate['extractionMethod'],
        'visibility': 'DRAFT_ONLY',
        'embedding_status': 'AVAILABLE_HASHED_384',
        'embedding_model': candidate.get('embeddingModel', 'gpir-domain-concepts-v1'),
        'metadata': {'schema': candidate['schema'], 'limitations': candidate['limitations'],
                     'workflowRunId': workflow_run_id, 'commitSha': commit_sha},
        'content': content[:MAX_TEXT],
        'embedding': pgvector_literal(document_embedding),
        'citation_complete': True
    }
    chunks = [{
            'content_hash': candidate['contentHash'],
            'chunk_id': chunk['chunk_id'],
            'locator': chunk['locator'],
            'start_offset': chunk['start'],
            'end_offset': chunk['end'],
            'content': chunk['text'],
            'embedding': pgvector_literal(embedding)
        } for chunk, embedding in zip(candidate['chunks'], vectors)]
    headers = {'apikey': service_role_key, 'Authorization': 'Bearer ' + service_role_key,
               'Content-Type': 'application/json'}
    request = urllib.request.Request(
        base + '/rest/v1/rpc/gpir_persist_research_draft',
        data=json.dumps({'p_draft': draft, 'p_chunks': chunks}).encode('utf-8'),
        headers=headers, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            result = json.loads(response.read().decode('utf-8'))
    except urllib.error.HTTPError as error:
        raise ValueError(f'SUPABASE_RPC_HTTP_{error.code}') from None
    if not isinstance(result, dict) or result.get('status') != 'persisted' or \
            result.get('chunksPersisted') != len(chunks):
        raise ValueError('SUPABASE_RPC_RESPONSE_INVALID')
    return result['chunksPersisted']

def process_batch(input_dir, draft_dir, receipt_path, max_documents=MAX_DOCUMENTS,
        publication_date=None, source_url=None, known_hashes=(), workflow_run_id=None, commit_sha=None,
        supabase_url=None, supabase_service_role_key=None):
    started = time.monotonic()
    if not isinstance(max_documents, int) or max_documents < 1 or max_documents > MAX_DOCUMENTS:
        raise ValueError('DOCUMENT_LIMIT_INVALID')
    root = pathlib.Path(input_dir)
    if not root.is_dir():
        raise ValueError('INPUT_DIRECTORY_UNAVAILABLE')
    resolved_root = root.resolve()
    discovered = sorted((path for path in root.rglob('*') if path.is_file() and not path.is_symlink() and
        path.resolve().is_relative_to(resolved_root) and not path.name.endswith('.metadata.json')),
        key=lambda path: path.as_posix().lower())
    eligible = [path for path in discovered if path.suffix.lower() in SUPPORTED_SUFFIXES]
    selected = eligible[:max_documents]
    existing_hashes = set(known_hashes)
    seen_hashes = set()
    processed = deduplicated = rejected = draft_artifacts = citation_complete = 0
    embeddings_generated = embedding_failures = persistence_failures = documents_persisted = 0
    citation_incomplete_not_persisted = 0
    persistence_errors = {}
    receipt = {
        'schema': 'gpir.research-ingestion-receipt.v1',
        'mode': 'draft_only',
        'status': 'DRAFT_ONLY_LOCAL',
        'persistenceStatus': 'NOT_CONFIGURED',
        'workflowRunId': workflow_run_id,
        'commitSha': commit_sha,
        'documentLimit': max_documents,
        'documentsDiscovered': len(discovered),
        'documentsEligible': len(eligible),
        'documentsDeferredByLimit': max(0, len(eligible) - len(selected)),
        'documentsProcessed': 0,
        'documentsDeduplicated': 0,
        'documentsRejected': 0,
        'draftArtifactsWritten': 0,
        'documentsPersistedAsDrafts': 0,
        'embeddingsGenerated': 0,
        'embeddingFailures': 0,
        'persistenceFailures': 0,
        'persistenceErrors': {},
        'citationIncompleteNotPersisted': 0,
        'embeddingStatus': 'AVAILABLE_HASHED_384',
        'onlineDiscoveryStatus': 'NOT_REQUESTED',
        'citationComplete': 0,
        'citationIncomplete': 0,
        'executionDurationMs': 0
    }
    for file in selected:
        try:
            if file.stat().st_size > MAX_BYTES:
                raise ValueError('INPUT_FILE_LIMIT')
            digest = hashlib.sha256(file.read_bytes()).hexdigest()
            if digest in existing_hashes or digest in seen_hashes:
                deduplicated += 1
                continue
            metadata = load_sidecar(file)
            date = metadata.get('publication_date') or publication_date
            url = metadata.get('source_url') or source_url
            title = metadata.get('source_title')
            candidate = prepare(file, date, url, title)
            seen_hashes.add(digest)
            processed += 1
            citation_complete += int(candidate['citationComplete'])
            name = candidate['documentIdentity'] + '-' + candidate['contentHash'] + '.json'
            target = pathlib.Path(draft_dir) / name
            if target.exists():
                deduplicated += 1
                processed -= 1
                citation_complete -= int(candidate['citationComplete'])
                continue
            atomic_json(target, candidate)
            draft_artifacts += 1
            embeddings_generated += 1 + len(candidate['chunks'])
            if supabase_url and supabase_service_role_key:
                if not candidate['citationComplete']:
                    citation_incomplete_not_persisted += 1
                else:
                    try:
                        persist_draft_candidate(candidate, supabase_url, supabase_service_role_key,
                                                workflow_run_id, commit_sha)
                        documents_persisted += 1
                    except (ValueError, TypeError, OSError, urllib.error.URLError,
                            json.JSONDecodeError) as error:
                        persistence_failures += 1
                        error_code = str(error) if re.fullmatch(r'SUPABASE_RPC_HTTP_[0-9]{3}', str(error)) \
                            else 'SUPABASE_RPC_FAILED'
                        persistence_errors[error_code] = persistence_errors.get(error_code, 0) + 1
        except (ValueError, TypeError, OSError, subprocess.SubprocessError, zipfile.BadZipFile,
                ET.ParseError, json.JSONDecodeError):
            rejected += 1
    receipt.update({
        'status': ('DRAFT_ONLY_PERSISTED' if supabase_url and supabase_service_role_key and
                   documents_persisted == processed and persistence_failures == 0 and
                   citation_incomplete_not_persisted == 0 else
                   'DRAFT_ONLY_PARTIAL' if supabase_url and supabase_service_role_key else
                   'DRAFT_ONLY_LOCAL'),
        'persistenceStatus': ('COMPLETE' if supabase_url and supabase_service_role_key and
                              documents_persisted == processed and persistence_failures == 0 and
                              citation_incomplete_not_persisted == 0 else
                              'PARTIAL' if supabase_url and supabase_service_role_key else
                              'NOT_CONFIGURED'),
        'documentsProcessed': processed,
        'documentsDeduplicated': deduplicated,
        'documentsRejected': rejected + len(discovered) - len(eligible),
        'draftArtifactsWritten': draft_artifacts,
        'citationComplete': citation_complete,
        'citationIncomplete': max(0, processed - citation_complete),
        'documentsPersistedAsDrafts': documents_persisted,
        'embeddingsGenerated': embeddings_generated,
        'embeddingFailures': embedding_failures,
        'persistenceFailures': persistence_failures,
        'persistenceErrors': persistence_errors,
        'citationIncompleteNotPersisted': citation_incomplete_not_persisted,
        'executionDurationMs': round((time.monotonic() - started) * 1000)
    })
    atomic_json(receipt_path, receipt)
    return receipt

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file', nargs='?')
    parser.add_argument('--mode', choices=('candidate', 'draft_only'), default='candidate')
    parser.add_argument('--publication-date')
    parser.add_argument('--source-url')
    parser.add_argument('--input-dir')
    parser.add_argument('--draft-dir')
    parser.add_argument('--receipt')
    parser.add_argument('--known-hashes')
    parser.add_argument('--max-documents', type=int, default=MAX_DOCUMENTS)
    parser.add_argument('--workflow-run-id', default=os.environ.get('GITHUB_RUN_ID'))
    parser.add_argument('--commit-sha', default=os.environ.get('GITHUB_SHA'))
    parser.add_argument('--discover-online', action='store_true')
    parser.add_argument('--registry-path')
    parser.add_argument('--supabase-url', default=os.environ.get('SUPABASE_URL'))
    parser.add_argument('--supabase-service-role-key', default=os.environ.get('SUPABASE_SERVICE_ROLE_KEY'))
    args=parser.parse_args()
    try:
        if args.mode == 'draft_only':
            if not all((args.input_dir, args.draft_dir, args.receipt)):
                raise ValueError('DRAFT_ONLY_PATHS_REQUIRED')
            known_hashes = pathlib.Path(args.known_hashes).read_text(encoding='utf-8').splitlines() if args.known_hashes else []
            online_documents = []
            if args.discover_online:
                online_documents = discover_online_documents(
                    args.input_dir, args.max_documents, args.registry_path)
            receipt = process_batch(args.input_dir, args.draft_dir, args.receipt,
                args.max_documents, args.publication_date, args.source_url, known_hashes,
                args.workflow_run_id, args.commit_sha, args.supabase_url,
                args.supabase_service_role_key)
            receipt['onlineDiscoveryStatus'] = 'EXECUTED' if args.discover_online else 'NOT_REQUESTED'
            receipt['onlineDocumentsDiscovered'] = len(online_documents)
            atomic_json(args.receipt, receipt)
            print(json.dumps(receipt, ensure_ascii=False))
        elif args.file and args.publication_date:
            print(json.dumps(prepare(args.file,args.publication_date,args.source_url),ensure_ascii=False))
        else:
            raise ValueError('CANDIDATE_INPUT_REQUIRED')
    except (ValueError,OSError,subprocess.SubprocessError,zipfile.BadZipFile,ET.ParseError,json.JSONDecodeError):
        parser.exit(2,'RESEARCH_INTAKE_DEFERRED: unsupported, missing/invalid evidence or local extraction unavailable\n')
