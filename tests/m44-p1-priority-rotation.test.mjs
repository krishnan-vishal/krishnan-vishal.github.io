import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import '../assets/js/announcement-lifecycle.js';
const lifecycle = globalThis.GPIRAnnouncementLifecycle;
const now = Date.parse('2026-12-19T08:00:00Z');
const stamp = h => new Date(now-h*3600000).toISOString();

test('all 35 eligible alerts remain visible and urgency preempts within LIVE without changing source times', () => {
    const ordinary = Array.from({length:34}, (_,i) => ({id:'a'+i,category:'Payments',publishedAt:stamp(1+i/10)}));
    const urgent = {id:'urgent',category:'Regulatory Actions',publishedAt:stamp(9)};
    const input = [...ordinary,urgent];
    const ordered = lifecycle.prioritizeRelay(input,now);
    assert.equal(ordered.length,35);
    assert.equal(ordered[0].id,'urgent');
    assert.equal(new Set(ordered.map(x=>x.id)).size,35);
    assert.equal(ordered[0].publishedAt,urgent.publishedAt);
    assert.equal(lifecycle.tickerFreshness(urgent.publishedAt,now+3*3600000),'LIVE');
    assert.equal(lifecycle.tickerFreshness(urgent.publishedAt,now+3*3600000+1),'RECENT');
    assert.equal(lifecycle.tickerFreshness(urgent.publishedAt,now+39*3600000+1),'LATEST_VERIFIED');
    assert.equal(lifecycle.tickerFreshness(urgent.publishedAt,now+63*3600000+1),'HISTORICAL');
    assert.equal(lifecycle.prioritizeRelay(input,now+63*3600000+1).some(x=>x.id==='urgent'),false);
    assert.equal(input.length,35);
});
test('LIVE is not displaced by older freshness classes; no fixed display cap', () => {
    const input = [{id:'recent',category:'Payment Suspension',publishedAt:stamp(13)}, {id:'live',category:'Payments',publishedAt:stamp(11)}];
    assert.deepEqual(lifecycle.prioritizeRelay(input,now).map(x=>x.id),['live','recent']);
    const smart = readFileSync(new URL('../assets/js/smart-intelligence.mjs',import.meta.url),'utf8');
    assert.match(smart,/prioritizeRelay\(matches, now\)\.map/);
});
test('MSBA and RathaGlobal searches enter every existing discovery cycle as leads only', () => {
    const data=JSON.parse(readFileSync(new URL('../sources.json',import.meta.url)));
    const names=['MSBA industry news','RathaGlobal research','RathaGlobal report discovery'];
    for (const name of names) {
        const entry=data['Google News GLOBAL '+name];
        assert.equal(entry.region,'GLOBAL');
        assert.equal(entry.p1_discovery,undefined);
        assert.equal(new URL(entry.url).hostname,'news.google.com');
    }
    assert.match(new URL(data['Google News GLOBAL RathaGlobal report discovery'].url).searchParams.get('q'),/Remittances and Diaspora Finance in a Fractured World/);
});
