import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visualTheme, renderVisualTemplate} from '../scripts/m44-visual-renderer.mjs';
test('governed categories select deterministic visual templates',()=>{
  for(const [category,expected] of [['Fraud and cybersecurity','risk'],['Payments licensing','regulation'],['Stablecoins','currency'],['B2B payments','commercial'],['Cross-border payments','network']]){
    assert.equal(visualTheme(category),expected);
  }
  assert.equal(visualTheme({category:'Payments',topicIds:['stablecoins'],title:'Issuer settlement'}),'currency');
});
test('rendering fails closed without an approved font',async()=>{
  await assert.rejects(renderVisualTemplate('Payments',[]),/Approved local font required/);
});
