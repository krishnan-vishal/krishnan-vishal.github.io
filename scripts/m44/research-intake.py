"""Offline research evidence candidate preparation; never authenticates or publishes.
The owner supplies an authorised local file. OCR/captions are unverified evidence,
not an approved publication. No network, model download, or production credentials.
"""
import argparse
import datetime
import hashlib
import json
import os
import pathlib
import re
import resource
import subprocess
import tempfile
import time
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
    '.mp4', '.mkv', '.webm', '.m4a', '.mp3', '.wav', '.txt', '.md', '.vtt', '.srt'))

def clean(text):
    return re.sub(r'\s+', ' ', text).strip()[:MAX_TEXT]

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

def prepare(file, published_date=None, source_url=None):
    file = pathlib.Path(file)
    date = datetime.date.fromisoformat(published_date) if published_date else None
    source_url = normalized_source_url(source_url)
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
        'claimedPublicationDate':date.isoformat() if date else None,
        'claimedPeriod':f'{date.year}-Q{(date.month-1)//3+1}' if date else None,
        'citationComplete':bool(source_url and date),
        'visibility':'DRAFT_ONLY_LOCAL','embeddingStatus':'UNAVAILABLE',
        'evidence':parts,'chunks':chunks,
        'limitations':['Source and publication date are unverified claims','Extraction may omit structure or content',
        'Draft-only local evidence; no database persistence or publication is performed']}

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

def process_batch(input_dir, draft_dir, receipt_path, max_documents=MAX_DOCUMENTS,
        publication_date=None, source_url=None, known_hashes=(), workflow_run_id=None, commit_sha=None):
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
    receipt = {
        'schema': 'gpir.research-ingestion-receipt.v1',
        'mode': 'draft_only',
        'status': 'DRAFT_ONLY_LOCAL',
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
        'embeddingStatus': 'UNAVAILABLE_NO_APPROVED_CAPABILITY',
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
            candidate = prepare(file, date, url)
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
        except (ValueError, TypeError, OSError, subprocess.SubprocessError, zipfile.BadZipFile,
                ET.ParseError, json.JSONDecodeError):
            rejected += 1
    receipt.update({
        'documentsProcessed': processed,
        'documentsDeduplicated': deduplicated,
        'documentsRejected': rejected + len(discovered) - len(eligible),
        'draftArtifactsWritten': draft_artifacts,
        'citationComplete': citation_complete,
        'citationIncomplete': max(0, processed - citation_complete),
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
    args=parser.parse_args()
    try:
        if args.mode == 'draft_only':
            if not all((args.input_dir, args.draft_dir, args.receipt)):
                raise ValueError('DRAFT_ONLY_PATHS_REQUIRED')
            known_hashes = pathlib.Path(args.known_hashes).read_text(encoding='utf-8').splitlines() if args.known_hashes else []
            print(json.dumps(process_batch(args.input_dir, args.draft_dir, args.receipt,
                args.max_documents, args.publication_date, args.source_url, known_hashes,
                args.workflow_run_id, args.commit_sha), ensure_ascii=False))
        elif args.file and args.publication_date:
            print(json.dumps(prepare(args.file,args.publication_date,args.source_url),ensure_ascii=False))
        else:
            raise ValueError('CANDIDATE_INPUT_REQUIRED')
    except (ValueError,OSError,subprocess.SubprocessError,zipfile.BadZipFile,ET.ParseError,json.JSONDecodeError):
        parser.exit(2,'RESEARCH_INTAKE_DEFERRED: unsupported, missing/invalid evidence or local extraction unavailable\n')
