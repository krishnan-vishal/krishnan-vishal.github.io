import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visualTheme, renderVisualTemplate, renderEditorialFramework, renderPublishedIntelligence} from '../scripts/m44-visual-renderer.mjs';
test('governed categories select deterministic visual templates',()=>{
  for(const [category,expected] of [['Fraud and cybersecurity','risk'],['Payments licensing','regulation'],['Stablecoins','currency'],['B2B payments','commercial'],['Cross-border payments','network']]){
    assert.equal(visualTheme(category),expected);
  }
  assert.equal(visualTheme({category:'Payments',topicIds:['stablecoins'],title:'Issuer settlement'}),'currency');
});
test('rendering fails closed without an approved font',async()=>{
  await assert.rejects(renderVisualTemplate('Payments',[]),/Approved local font required/);
});

test('editorial Satori rejects non-public and unapproved material before rendering',async()=>{await assert.rejects(renderEditorialFramework({status:'DRAFT',accessClass:'PUBLIC'},[]),/BLOG_PUBLIC_APPROVAL_REQUIRED/);await assert.rejects(renderEditorialFramework({status:'APPROVED_PUBLIC_BLOG',accessClass:'ENTITLED'},[]),/BLOG_PUBLIC_APPROVAL_REQUIRED/);await assert.rejects(renderEditorialFramework({status:'APPROVED_PUBLIC_BLOG',accessClass:'PUBLIC'},[]),/Approved local font required/);});

import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
test('Satori renders distinct governed record graphics with a real local font',async(t)=>{
 const record={id:'fixture-1',title:'Published settlement infrastructure development',status:'GPIR_CLASSIFIED',contentStatus:'SOURCE_VERIFIED',category:'Payment infrastructure',summary:'Higher funding costs could lead to increased liquidity management expenses for payment providers.',publicationDate:'2026-12-01',source:{name:'Fixture authority',url:'https://example.org/statement'}};
 await assert.rejects(renderPublishedIntelligence({...record,contentStatus:'APPROVED_METADATA'},[]),/PUBLIC_INTELLIGENCE_APPROVAL_REQUIRED/);
 let file=process.env.GPIR_RENDER_FONT;
 if(!file){try{file=execFileSync('fc-match',['-f','%{file}','DejaVu Sans'],{encoding:'utf8'});}catch{if(process.platform!=='linux'){t.skip('Local font required');return;}throw Error('CI local font required');}}
 const fonts=[{name:'DejaVu Sans',data:readFileSync(file),weight:400}];
 const first=await renderPublishedIntelligence(record,fonts);
 const second=await renderPublishedIntelligence({...record,title:'Bank A and Bank B eye 24/7 payments',summary:'Bank A and Bank B are exploring round-the-clock payment services.'},fonts);
 assert.match(first,/^<svg[^>]*width="1000"[^>]*height="660"/);
 assert.notEqual(first,second);
 assert.doesNotMatch(first,/<script|<foreignObject|onload\s*=/i);
 const timeline=await renderPublishedIntelligence({...record,contentStatus:'CONTENT_VERIFIED',developments:[{date:'2026-11-01',summary:'Verified development with extensive contextual evidence. '.repeat(4)},{date:'2026-11-02',summary:'Another verified development with distinct institutional evidence. '.repeat(4)}]},fonts);
 assert.match(timeline,/^<svg/);assert.notEqual(first,timeline);
 const comparison=await renderPublishedIntelligence({...record,summary:'Tokenized deposits are bank liabilities whereas stablecoins have a different issuer structure.'},fonts);
 assert.notEqual(first,comparison);assert.notEqual(second,comparison);
 await assert.rejects(renderPublishedIntelligence({...record,summary:'Share LinkedIn Facebook Twitter Copy Link. '+record.summary},fonts),/NO_ANALYTICAL_COMPOSITION/);
});
