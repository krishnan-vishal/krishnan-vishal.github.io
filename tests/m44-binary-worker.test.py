import importlib.util, pathlib, tempfile, unittest, shutil, subprocess, os, socket
from unittest.mock import patch
ROOT=pathlib.Path(__file__).resolve().parents[1]
def module(name):
    spec=importlib.util.spec_from_file_location(name,ROOT/'scripts'/'m44'/name)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
worker=module('binary-worker.py')
extract=module('binary-extract.py')
LEAD={'key':'a'*64,'version':'m44-binary-v1','format':'png','url':'https://authority.example/report.png'}
class WorkerTest(unittest.TestCase):
    def test_required_runtime(self):
        if os.getenv('M44_REQUIRE_SANDBOX')=='1':
            for name in ('sudo','bwrap','convert','tesseract','ffmpeg'):
                self.assertIsNotNone(shutil.which(name),name)
    def test_replay(self):
        def download(lead,path):path.write_bytes(b'fixture');return worker.sha(b'fixture')
        def parse(path):return {'status':'EXTRACTED','method':'ocr-tesseract-eng','text':'Payment evidence'}
        r=worker.work(LEAD,download,parse)
        self.assertEqual(r['status'],'EXTRACTED');self.assertEqual(r['sha256'],r['replay_sha256'])
        self.assertEqual(r['text_sha256'],worker.sha(b'Payment evidence'))
    def test_mismatch(self):
        def download(lead,path):return worker.sha(path.name.encode())
        self.assertEqual(worker.work(LEAD,download,lambda _:self.fail('unexpected extract'))['reason'],'REPLAY_MISMATCH')
    def test_unsafe_ip(self):
        with patch.object(socket,'getaddrinfo',return_value=[(2,1,6,'',('127.0.0.1',443))]):
            with self.assertRaisesRegex(ValueError,'NON_PUBLIC_IP'):worker.download(LEAD,pathlib.Path('unused'))
    def test_sandbox_failure(self):
        with tempfile.TemporaryDirectory() as t:
            f=pathlib.Path(t)/'x.png';f.write_bytes(b'fixture')
            with patch.object(subprocess,'run',return_value=subprocess.CompletedProcess([],1)):
                self.assertEqual(worker.sandbox(f)['reason'],'SANDBOX_UNAVAILABLE')
    def test_private_checkout_staging_is_readonly_and_cleaned(self):
        with tempfile.TemporaryDirectory() as t:
            private=pathlib.Path(t)
            f=private/'x.png';f.write_bytes(b'public fixture')
            staged=[]
            def check(args,**kwargs):
                self.assertIn('--unshare-user',args)
                self.assertIn('--disable-userns',args)
                self.assertNotIn('--share-net',args)
                self.assertIn('--clearenv',args)
                self.assertIn('/etc/alternatives',args)
                for i,a in enumerate(args):
                    if a=='--ro-bind' and args[i+2] in ('/worker.py','/input.png'):
                        path=pathlib.Path(args[i+1]);staged.append(path)
                        self.assertEqual(path.parent.parent,pathlib.Path('/tmp'))
                        self.assertEqual(path.parent.stat().st_mode & 0o777,0o711)
                        self.assertEqual(path.stat().st_mode & 0o777,0o444)
                self.assertEqual(len(staged),2)
                self.assertEqual(staged[1].read_bytes(),b'public fixture')
                self.assertNotIn(str(private),' '.join(args))
                return subprocess.CompletedProcess([],1)
            with patch.object(subprocess,'run',side_effect=check):
                self.assertEqual(worker.sandbox(f)['reason'],'SANDBOX_UNAVAILABLE')
            self.assertTrue(all(not path.parent.exists() for path in staged))
            self.assertTrue(f.exists())
    @unittest.skipUnless(shutil.which('convert') and shutil.which('tesseract'),'local OCR tools unavailable')
    def test_real_image(self):
        with tempfile.TemporaryDirectory() as t:
            f=pathlib.Path(t)/'x.png'
            subprocess.run(['convert','-background','white','-fill','black','-font','DejaVu-Sans','-pointsize','42',
                            'label:PAYMENT INTELLIGENCE REPORT',str(f)],check=True,stdout=subprocess.DEVNULL)
            r=extract.extract(f);self.assertEqual(r['method'],'ocr-tesseract-eng');self.assertIn('PAYMENT',r['text'])
            if os.getenv('M44_REQUIRE_SANDBOX')=='1':
                secured=worker.sandbox(f)
                self.assertEqual(secured['status'],'EXTRACTED',secured)
                self.assertIn('PAYMENT',secured['text'])
    @unittest.skipUnless(shutil.which('convert') and shutil.which('pdftoppm') and shutil.which('tesseract'),'local PDF OCR unavailable')
    def test_real_scanned_pdf(self):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t); jpg=root/'scan.jpg'; f=root/'scan.pdf'
            subprocess.run(['convert','-background','white','-fill','black','-font','DejaVu-Sans','-pointsize','32',
                'label:PAYMENT REPORT','-gravity','center','-extent','800x160','-colorspace','sRGB','-type','TrueColor',str(jpg)],check=True)
            im=jpg.read_bytes(); stream=b'q 800 0 0 160 0 0 cm /Im0 Do Q'
            objects=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
                b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 800 160] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>',
                b'<< /Type /XObject /Subtype /Image /Width 800 /Height 160 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+str(len(im)).encode()+b' >>\nstream\n'+im+b'\nendstream',
                b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream']
            pdf=b'%PDF-1.4\n'; offsets=[]
            for i,o in enumerate(objects,1):
                offsets.append(len(pdf));pdf+=f'{i} 0 obj\n'.encode()+o+b'\nendobj\n'
            xref=len(pdf);pdf+=b'xref\n0 6\n0000000000 65535 f \n'+b''.join(f'{o:010d} 00000 n \n'.encode() for o in offsets)
            pdf+=f'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n'.encode();f.write_bytes(pdf)
            r=extract.extract(f);self.assertEqual(r['method'],'ocr-pdf-tesseract-eng');self.assertIn('PAYMENT',r['text'])
            if os.getenv('M44_REQUIRE_SANDBOX')=='1':
                self.assertEqual(worker.sandbox(f)['method'],'ocr-pdf-tesseract-eng')
    def test_speech_build_keeps_pinned_checkout_readonly(self):
        script=(ROOT/'scripts/m44/prepare-binary-asr.sh').read_text()
        self.assertIn('--ro-bind "$src" /upstream',script)
        self.assertIn('--unshare-all',script)
        self.assertIn('--disable-userns',script)
        self.assertNotIn('--share-net',script)
        self.assertIn('cp -R --no-preserve=ownership,mode /upstream/. /tmp/whisper-src/',script)
        self.assertIn('cmake -S /tmp/whisper-src -B /build',script)
        self.assertIn('cmake --build /build --target whisper-cli',script)
        self.assertNotIn('cmake -S /upstream',script)
    def test_hosted_speech(self):
        if os.getenv('M44_REQUIRE_ASR')!='1':self.skipTest('pinned model unavailable in this execution environment')
        self.assertIsNotNone(shutil.which('espeak-ng'))
        with tempfile.TemporaryDirectory() as t:
            f=pathlib.Path(t)/'speech.wav'
            subprocess.run(['espeak-ng','-s','130','-w',str(f),'Payment intelligence report. International payment settlement.'],check=True)
            result=worker.sandbox(f)
            self.assertEqual(result['status'],'EXTRACTED',result)
            self.assertEqual(result['method'],'speech-whisper-cpp-tiny-30s')
            self.assertIn('payment',result['text'].lower())
    @unittest.skipUnless(shutil.which('ffmpeg'),'local FFmpeg unavailable')
    def test_real_caption(self):
        with tempfile.TemporaryDirectory() as t:
            root=pathlib.Path(t);f=root/'source.mp4';s=root/'caption.srt'
            s.write_text('1\n00:00:00,000 --> 00:00:01,500\nPayment intelligence evidence\n')
            subprocess.run(['ffmpeg','-nostdin','-v','error','-f','lavfi','-i','color=s=128x128:r=1:d=2','-i',str(s),
                            '-c:v','mpeg4','-c:s','mov_text','-t','2',str(f)],check=True)
            r=extract.extract(f);self.assertEqual(r['method'],'embedded-captions');self.assertIn('Payment intelligence evidence',r['text'])
            if os.getenv('M44_REQUIRE_SANDBOX')=='1':
                secured=worker.sandbox(f)
                self.assertEqual(secured['status'],'EXTRACTED',secured)
                self.assertEqual(secured['method'],'embedded-captions')
                self.assertIn('Payment intelligence evidence',secured['text'])
if __name__=='__main__':unittest.main()
