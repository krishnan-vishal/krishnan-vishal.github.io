import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { extractOfficialDocument, documentFormat, discoverOfficialAttachments, discoverFeedAttachments, isDeferredMediaUrl } from '../supabase/functions/_shared/gpir-document-evidence.mjs';
import { validateCandidateSource } from '../supabase/functions/_shared/gpir-intelligence-validation.mjs';

const date = '2026-12-15T00:00:00.000Z';
const wording = [
  'Published 15 December 2026.',
  'The authority announced that regulated payment providers will extend cross-border settlement services to businesses and households across participating markets.',
  'Participating banks must complete settlement testing and fraud controls before the payment network allows transfers across the newly approved international corridors.',
  'The regulator published operational rules requiring each provider to reconcile merchant payouts and report payments activity throughout the phased implementation.',
  'The programme specifies independent audits and transaction monitoring requirements for all licensed institutions operating the new settlement infrastructure.'
].join(' ');
const mime = {docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',txt:'text/plain',vtt:'text/vtt',srt:'application/x-subrip'};
// Standard ZIP central-directory fixture using actual deflate compression.
function zip(files) {
  const local=[], central=[]; let offset=0;
  for (const [name,body] of Object.entries(files)) {
    const n=Buffer.from(name), raw=Buffer.from(body), packed=deflateRawSync(raw);
    const l=Buffer.alloc(30), c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(20,4); l.writeUInt16LE(8,8);
    l.writeUInt32LE(packed.length,18); l.writeUInt32LE(raw.length,22); l.writeUInt16LE(n.length,26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(20,6); c.writeUInt16LE(8,10);
    c.writeUInt32LE(packed.length,20); c.writeUInt32LE(raw.length,24); c.writeUInt16LE(n.length,28);
    c.writeUInt32LE(offset,42);
    local.push(l,n,packed); central.push(c,n); offset+=l.length+n.length+packed.length;
  }
  const directory=Buffer.concat(central), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(files).length,8);
  end.writeUInt16LE(Object.keys(files).length,10); end.writeUInt32LE(directory.length,12); end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,directory,end]);
}
const docx = (body=wording)=>zip({'[Content_Types].xml':'<Types/>','word/document.xml':'<w:document><w:body><w:p><w:r><w:t>'+body+'</w:t></w:r></w:p></w:body></w:document>'});
const pptx = zip({'[Content_Types].xml':'<Types/>','ppt/slides/slide1.xml':'<p:sld><a:t>'+wording+'</a:t></p:sld>'});
const xlsx = zip({'[Content_Types].xml':'<Types/>','xl/sharedStrings.xml':'<sst><si><t>'+wording+'</t></si></sst>',
  'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>'});
const url = ext=>'https://authority.example/reports/payments.'+ext;
function response(ext, body, u=url(ext), type=mime[ext]) {
  const r=new Response(body,{headers:{'content-type':type}}); Object.defineProperty(r,'url',{value:u}); return r;
}
for (const [ext,body,locator] of [['docx',docx(),'word/document.xml'],['pptx',pptx,'ppt/slides/slide1.xml'],
  ['xlsx',xlsx,'xl/worksheets/sheet1.xml'],['txt',wording,'text'],['vtt','WEBVTT\n\n00:00:00.000 --> 00:00:10.000\n'+wording,'text'],
  ['srt','1\n00:00:00,000 --> 00:00:10,000\n'+wording,'text']]) {
  test('direct '+ext+' retains original evidence and independently passes publication gate',async()=>{
    const extracted=await extractOfficialDocument(response(ext,body),{sourceUrl:url(ext),indexPublishedAt:date});
    assert.equal(extracted.audit.date_locator,locator);
    assert.equal(extracted.audit.publication_date,'2026-12-15');
    assert.match(extracted.audit.sha256,/^[a-f0-9]{64}$/);
    const source={source_id:'T1',source_name:'Payments Authority',official_url:'https://authority.example',source_status:'GREEN',trust_tier:'T1'};
    const candidate={id:'candidate',source_id:'T1',canonical_url:url(ext),title:'Payment settlement framework',published_at:date,confidence_score:70};
    const result=await validateCandidateSource({candidate,source,fetchImpl:async()=>response(ext,body),now:()=>Date.parse(date)});
    assert.equal(result.decision,'PUBLISHED',result.reasonCode);
    assert.equal(result.validationPayload.document_evidence.sha256,extracted.audit.sha256);
    const low=await validateCandidateSource({candidate:{...candidate,confidence_score:69},source,fetchImpl:async()=>response(ext,body),now:()=>Date.parse(date)});
    assert.equal(low.decision,'REVIEW');
    const amber=await validateCandidateSource({candidate,source:{...source,source_status:'AMBER'},fetchImpl:async()=>{throw Error('Unexpected fetch')},now:()=>Date.parse(date)});
    assert.notEqual(amber.decision,'PUBLISHED');
  });
}
test('mismatched dates, MIME, cross-origin, oversized, unsafe XML and ZIP traversal fail closed',async()=>{
  const opts={sourceUrl:url('docx'),indexPublishedAt:date};
  await assert.rejects(extractOfficialDocument(response('docx',docx('Published 2026-12-14')),opts),/DATE_UNCORROBORATED/);
  await assert.rejects(extractOfficialDocument(response('docx',docx(),url('docx'),'image/jpeg'),opts),/TYPE_UNSUPPORTED/);
  await assert.rejects(extractOfficialDocument(response('docx',docx(),'https://evil.example/reports/payments.docx'),opts),/ORIGIN_INVALID/);
  await assert.rejects(extractOfficialDocument(response('docx',new Uint8Array(2_000_001)),opts),/SIZE_LIMIT/);
  await assert.rejects(extractOfficialDocument(response('docx',docx('<!DOCTYPE evil>')),opts),/XML_UNSAFE/);
  await assert.rejects(extractOfficialDocument(response('docx',zip({'../escape':'x'})),opts),/ZIP_UNSAFE/);
  await assert.rejects(extractOfficialDocument(response('docx',zip({'[Content_Types].xml':'x','word/document.xml':'x'.repeat(4_000_001)})),opts),/ZIP_LIMIT/);
  assert.equal(documentFormat('image/jpeg','https://authority.example/file.jpg'),null);
  assert.equal(documentFormat('video/mp4','https://authority.example/file.mp4'),null);
  assert.equal(isDeferredMediaUrl('https://authority.example/file.mp4'),true);
  assert.equal(isDeferredMediaUrl('http://authority.example/file.mp4'),false);
  assert.equal(isDeferredMediaUrl('https://authority.example/file.xlsx'),false);
});


test('XLSX requires referenced literal cells; unused date and cached formula cannot authorize publication', async()=>{
  const opts={sourceUrl:url('xlsx'),indexPublishedAt:date};
  const workbook=sheet=>zip({'[Content_Types].xml':'<Types/>','xl/sharedStrings.xml':'<sst><si><t>'+wording+'</t></si></sst>',
    'xl/worksheets/sheet1.xml':'<worksheet><sheetData><row>'+sheet+'</row></sheetData></worksheet>'});
  await assert.rejects(extractOfficialDocument(response('xlsx',workbook('<c t="inlineStr"><is><t>Only undated text.</t></is></c>')),opts),/DATE_UNCORROBORATED/);
  await assert.rejects(extractOfficialDocument(response('xlsx',workbook('<c t="s"><v>19</v></c>')),opts),/XLSX_REFERENCE_INVALID/);
  await assert.rejects(extractOfficialDocument(response('xlsx',workbook('<c t="s"><f>1+1</f><v>0</v></c>')),opts),/ZIP_INVALID/);
  const repeated=workbook('<c t="s"><v>0</v></c>'.repeat(300));
  await assert.rejects(extractOfficialDocument(response('xlsx',repeated),opts),/TEXT_LIMIT/);
});
const parent={title:'Official payment report',url:'https://authority.example/news/report',indexPublishedAt:date};
const approved=u=>new URL(u).hostname==='authority.example';
test('official attachment discovery is date-scoped, bounded and only generates hints',()=>{
  const html='<script><a href="/fake.docx">Hidden script</a></script><a href="https://evil.example/file.pdf">Wrong host</a>'+
    '<a href="/report.xlsx">Annual payment report workbook</a><a href="/report.xlsx">Duplicate</a>'+
    '<track kind="subtitles" src="/report.vtt"><a href="/image.jpg">Image</a><video src="/video.mp4">';
  const found=discoverOfficialAttachments(html,parent,approved,2);
  assert.deepEqual(found.map(i=>i.url),['https://authority.example/report.xlsx','https://authority.example/report.vtt']);
  assert.ok(found.every(i=>i.indexPublishedAt===date&&i.discovery.parent_url===parent.url));
  assert.deepEqual(discoverOfficialAttachments(html,{...parent,indexPublishedAt:null},approved,2),[]);
  assert.deepEqual(discoverOfficialAttachments(html,parent,approved,0),[]);
  assert.deepEqual(discoverOfficialAttachments(html,parent,approved,2,true).map(i=>i.url),['https://authority.example/image.jpg','https://authority.example/video.mp4']);
});
test('RSS and Atom enclosures only attach to dated approved parent and deduplicate',()=>{
  const rss='<rss><channel><item><link>'+parent.url+'</link><enclosure url="/report.xlsx"/>'+
    '<enclosure url="/report.xlsx"/><enclosure url="https://evil.example/file.pdf"/><enclosure url="/briefing.mp4"/></item>'+
    '<item><link>https://authority.example/unknown</link><enclosure url="/unknown.docx"/></item></channel></rss>';
  assert.deepEqual(discoverFeedAttachments(rss,parent.url,[parent],approved).map(i=>i.url),['https://authority.example/report.xlsx']);
  assert.deepEqual(discoverFeedAttachments(rss,parent.url,[parent],approved,10,true).map(i=>i.url),['https://authority.example/briefing.mp4']);
  const atom='<feed><entry><link rel="alternate" href="'+parent.url+'"/><link rel="enclosure" href="/report.vtt"/></entry></feed>';
  assert.deepEqual(discoverFeedAttachments(atom,parent.url,[parent],approved).map(i=>i.url),['https://authority.example/report.vtt']);
});
