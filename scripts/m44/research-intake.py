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
import xml.etree.ElementTree as ET
import zipfile

MAX_BYTES = 16 * 1024 * 1024
MAX_TEXT = 100_000
MAX_UNPACK = 32 * 1024 * 1024
MAX_PARTS = 40

def clean(text):
    return re.sub(r'\s+', ' ', text).strip()[:MAX_TEXT]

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

def prepare(file, published_date):
    file = pathlib.Path(file)
    date = datetime.date.fromisoformat(published_date)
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
    return {'schema':'gpir.research-candidate.v1','status':'UNVERIFIED',
        'sha256':hashlib.sha256(data).hexdigest(),'format':suffix[1:],
        'extractionMethod':method,'claimedPublicationDate':date.isoformat(),
        'claimedPeriod':f'{date.year}-Q{(date.month-1)//3+1}',
        'evidence':parts,'limitations':['Owner-supplied date unverified','Extraction may omit structure or content',
        'Not approved; independent corroboration and existing publication validation required']}

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('file')
    parser.add_argument('--publication-date',required=True)
    args=parser.parse_args()
    try:
        print(json.dumps(prepare(args.file,args.publication_date),ensure_ascii=False))
    except (ValueError,OSError,subprocess.SubprocessError,zipfile.BadZipFile,ET.ParseError):
        parser.exit(2,'RESEARCH_INTAKE_DEFERRED: unsupported, missing/invalid evidence or local extraction unavailable\n')
