"""Trusted, credential-free wrapper: public HTTPS byte download and two isolated replays."""
import hashlib, http.client, ipaddress, json, os, pathlib, resource, shutil, socket, ssl, subprocess, sys, tempfile
from urllib.parse import urlsplit

CAP=2_000_000
MIME={'jpg':{'image/jpeg'},'jpeg':{'image/jpeg'},'png':{'image/png'},'webp':{'image/webp'},'pdf':{'application/pdf'},
      'mp4':{'video/mp4','audio/mp4'},'m4a':{'audio/mp4','audio/x-m4a'},'mp3':{'audio/mpeg'},
      'wav':{'audio/wav','audio/x-wav'},'webm':{'video/webm','audio/webm'},'mkv':{'video/x-matroska'},
      'ogg':{'audio/ogg','video/ogg','application/ogg'}}
def sha(b):return hashlib.sha256(b).hexdigest()
def download(lead,destination):
    u=urlsplit(lead['url']); kind=lead['format']
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.port or u.query or u.fragment or not u.path.lower().endswith('.'+kind) or kind not in MIME:
        raise ValueError('URL')
    addresses=socket.getaddrinfo(u.hostname,443,type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise ValueError('NON_PUBLIC_IP')
    # Pin the resolved public IP for this connection while preserving hostname TLS verification.
    ip=addresses[0][4][0]
    c=http.client.HTTPSConnection(u.hostname,443,timeout=8,context=ssl.create_default_context())
    c._create_connection=lambda address,timeout,source_address: socket.create_connection((ip,443),timeout,source_address)
    try:
        c.request('GET',u.path,headers={'User-Agent':'GPIR-ResearchBot/1.0 (+https://fintechoisis.com)','Accept':','.join(MIME[kind]),'Accept-Encoding':'identity'})
        r=c.getresponse()
        if r.status!=200 or r.getheader('Content-Type','').split(';')[0].strip().lower() not in MIME[kind] or r.getheader('Content-Encoding','identity')!='identity':raise ValueError('RESPONSE')
        length=r.getheader('Content-Length')
        if length and (not length.isdigit() or int(length)>CAP):raise ValueError('SIZE')
        data=r.read(CAP+1)
        if not data or len(data)>CAP:raise ValueError('SIZE')
        destination.write_bytes(data)
        return sha(data)
    finally:c.close()
def sandbox(file):
    asr=pathlib.Path(os.environ.get("GPIR_ASR_PATH","/nonexistent"))
    script=pathlib.Path(__file__).with_name('binary-extract.py').resolve()
    # Namespaced UID cannot traverse the runner's private checkout or temp directories.
    # Only public source bytes and reviewed parser/model are staged; no lead/receipt or credentials.
    with tempfile.TemporaryDirectory(prefix='gpir-bwrap-',dir='/tmp') as staging:
        stage=pathlib.Path(staging)
        stage.chmod(0o711)
        parser=stage/'worker.py'
        public_input=stage/('input'+file.suffix)
        shutil.copyfile(script,parser)
        shutil.copyfile(file,public_input)
        parser.chmod(0o444)
        public_input.chmod(0o444)
        target='/input'+file.suffix
        args=['sudo','-n','bwrap','--unshare-all','--die-with-parent','--new-session',
              '--unshare-user','--uid','65534','--gid','65534','--disable-userns','--clearenv','--ro-bind','/usr','/usr',
              '--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
              '--proc','/proc','--dev','/dev','--perms','1777','--tmpfs','/tmp','--dir','/etc','--ro-bind','/etc/ld.so.cache','/etc/ld.so.cache','--ro-bind-try','/etc/alternatives','/etc/alternatives','--ro-bind-try','/etc/fonts','/etc/fonts',
              '--ro-bind',str(parser),'/worker.py','--ro-bind',str(public_input),target,'--setenv','PATH','/usr/bin:/bin',
              '--setenv','LANG','C.UTF-8']
        if (asr/'whisper-cli').is_file() and (asr/'model.bin').is_file():
            if (asr/'model.bin').stat().st_size<=80_000_000 and sha((asr/'model.bin').read_bytes())=='be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21':
                executable=stage/'whisper-cli'
                model=stage/'model.bin'
                shutil.copyfile(asr/'whisper-cli',executable)
                shutil.copyfile(asr/'model.bin',model)
                executable.chmod(0o555)
                model.chmod(0o444)
                if sha(model.read_bytes())!='be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21':
                    return {'status':'DEFERRED','reason':'ASR_MODEL_UNAVAILABLE'}
                args+=['--dir','/asr','--ro-bind',str(executable),'/asr/whisper-cli',
                    '--ro-bind',str(model),'/asr/model.bin']
        # CI uses synthetic fixtures only. Never forward this variable in the production environment.
        if os.getenv('M44_REQUIRE_ASR')=='1':
            args+=['--setenv','M44_FIXTURE_DIAGNOSTICS','1']
        args+=['--chdir','/tmp','/usr/bin/python3','/worker.py',target]
        # No workspace, home, tokens or network; sandbox cannot modify trusted output path.
        with tempfile.TemporaryFile() as output:
            def sandbox_limits():
                resource.setrlimit(resource.RLIMIT_FSIZE,(4_000_000,4_000_000))
            result=subprocess.run(args,stdout=output,stderr=None if os.getenv('M44_REQUIRE_SANDBOX')=='1' or os.getenv('M44_REQUIRE_ASR')=='1' else subprocess.DEVNULL,timeout=100,preexec_fn=sandbox_limits,env={'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'})
            if result.returncode:return {'status':'DEFERRED','reason':'SANDBOX_UNAVAILABLE'}
            output.seek(0); raw=output.read(100_001)
            if len(raw)>100_000:return {'status':'DEFERRED','reason':'EXTRACTION_DEFERRED'}
            return json.loads(raw)
def work(lead,downloader=download,extractor=sandbox):
    base={'key':lead['key'],'version':lead['version']}
    def defer(reason):return {**base,'status':'DEFERRED','reason':reason}
    with tempfile.TemporaryDirectory(prefix='gpir-binary-') as tmp:
        files=[pathlib.Path(tmp)/(x+'.'+lead['format']) for x in ('first','second')]
        try: hashes=[downloader(lead,f) for f in files]
        except (ValueError,OSError,http.client.HTTPException):return defer('DOWNLOAD_DEFERRED')
        if hashes[0]!=hashes[1]:return defer('REPLAY_MISMATCH')
        try: results=[extractor(f) for f in files]
        except (ValueError,OSError,subprocess.SubprocessError):return defer('EXTRACTION_DEFERRED')
        if results[0]!=results[1]:return defer('REPLAY_MISMATCH')
        r=results[0]
        if r.get('status')!='EXTRACTED':return defer(r.get('reason') if r.get('reason') in {'SANDBOX_UNAVAILABLE','EXTRACTION_DEFERRED','ASR_MODEL_UNAVAILABLE'} else 'EXTRACTION_DEFERRED')
        text=r.get('text')
        if not isinstance(text,str) or not text.strip() or len(text)>12000:return defer('EXTRACTION_DEFERRED')
        digest=sha(text.encode())
        return {**base,'status':'EXTRACTED','method':r['method'],'text':text,'sha256':hashes[0],
                'replay_sha256':hashes[1],'text_sha256':digest,'replay_text_sha256':digest}
if __name__=='__main__':
    lead=json.loads(pathlib.Path(sys.argv[1]).read_text())['lead']
    result=work(lead)
    with open(sys.argv[2],'x',encoding='utf-8') as out:
        json.dump({'lead':lead,'receipt':result},out,ensure_ascii=False)
