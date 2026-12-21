"""Parser executed only in the no-network sandbox. Stdout is private JSON."""
import json, os, pathlib, re, resource, subprocess, sys, tempfile

MAX_TEXT=12000
MAX_BYTES=2_000_000
FIXTURE_DIAGNOSTICS=os.getenv('M44_FIXTURE_DIAGNOSTICS')=='1'
def limits():
    resource.setrlimit(resource.RLIMIT_FSIZE,(4_000_000,4_000_000))
    resource.setrlimit(resource.RLIMIT_AS,(2*1024**3,2*1024**3))
    resource.setrlimit(resource.RLIMIT_CPU,(25,25))
def command(args, output):
    with open(output,'wb') as out:
        subprocess.run(args,stdout=out,stderr=None if FIXTURE_DIAGNOSTICS else subprocess.DEVNULL,check=True,timeout=28,
            preexec_fn=limits,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8','OMP_THREAD_LIMIT':'1'})
    return pathlib.Path(output).read_text(encoding='utf-8')
def normalize(text):
    return re.sub(r'\s+',' ',text).strip()[:MAX_TEXT]
def extract(file):
    file=pathlib.Path(file)
    if file.stat().st_size>MAX_BYTES: raise ValueError('SIZE')
    data=file.read_bytes(); ext=file.suffix.lower()
    with tempfile.TemporaryDirectory() as tmp:
        out=pathlib.Path(tmp)/'out'
        if ext in ('.jpg','.jpeg','.png','.webp'):
            if not (data.startswith(b'\xff\xd8\xff') or data.startswith(b'\x89PNG\r\n\x1a\n') or
                    data[:4]==b'RIFF' and data[8:12]==b'WEBP'): raise ValueError('SIGNATURE')
            text=command(['tesseract',str(file),'stdout','-l','eng'],out)
            method='ocr-tesseract-eng'
        elif ext=='.pdf':
            if not data.startswith(b'%PDF-'):raise ValueError('SIGNATURE')
            prefix=str(pathlib.Path(tmp)/'page')
            # bounded partial OCR; never claim complete scanned document.
            command(['pdftoppm','-f','1','-l','3','-scale-to','1800','-png',str(file),prefix],out)
            pages=sorted(pathlib.Path(tmp).glob('page-*.png'))
            if not pages or len(pages)>3:raise ValueError('PAGES')
            text=' '.join(command(['tesseract',str(p),'stdout','-l','eng'],out) for p in pages)
            method='ocr-pdf-tesseract-eng'
        else:
            demux={'mp4':'mov','m4a':'mov','mkv':'matroska','webm':'matroska','mp3':'mp3','wav':'wav','ogg':'ogg'}[ext[1:]]
            options=['-enable_drefs','0'] if demux=='mov' else []
            try:
                text=command(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file,pipe','-f',demux,*options,
                    '-i',str(file),'-t','120','-map','0:s:0','-f','webvtt','-'],out)
                if not re.search(r'\d{2}:\d{2}(?::\d{2})?\.\d{3}\s+-->',text):raise ValueError('NO_CAPTIONS')
                method='embedded-captions'
            except (ValueError,subprocess.SubprocessError):
                # Speech model is prepared by the credential-free setup step.
                # First 30 seconds only: bounded sample, not a full transcription.
                if not pathlib.Path('/asr/whisper-cli').is_file() or not pathlib.Path('/asr/model.bin').is_file():
                    return {'status':'DEFERRED','reason':'ASR_MODEL_UNAVAILABLE'}
                audio=pathlib.Path(tmp)/'audio.wav'
                command(['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file,pipe','-f',demux,*options,
                    '-i',str(file),'-t','30','-vn','-ac','1','-ar','16000','-c:a','pcm_s16le',str(audio)],out)
                if not audio.exists() or audio.stat().st_size < 1024:raise ValueError('NO_AUDIO')
                prefix=str(pathlib.Path(tmp)/'speech')
                command(['/asr/whisper-cli','-m','/asr/model.bin','-f',str(audio),'-ng','-t','2','-l','auto',
                    '-tp','0','-nf','-otxt','-of',prefix],out)
                text=pathlib.Path(prefix+'.txt').read_text(encoding='utf-8')
                method='speech-whisper-cpp-tiny-30s'
    text=normalize(text)
    if not text:raise ValueError('EMPTY')
    return {'status':'EXTRACTED','method':method,'text':text}
if __name__=='__main__':
    try: print(json.dumps(extract(sys.argv[1]),ensure_ascii=False))
    except (ValueError,KeyError,OSError,subprocess.SubprocessError,UnicodeError) as exc:
        if FIXTURE_DIAGNOSTICS:
            print('Synthetic fixture extraction error:',type(exc).__name__,str(exc),file=sys.stderr)
        print(json.dumps({'status':'DEFERRED','reason':'EXTRACTION_DEFERRED'}))
