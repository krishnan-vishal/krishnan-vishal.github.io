#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectEditorialTopicOverlaps, assertOwnerApprovalForTopicDestruction } from '../assets/js/gpir-topic-intelligence.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const index = read('index.html');
const dashboard = read('global-b2b-cross-border-money-movement-dashboard-10-07-2026/index.html');
const research = read('global-trade-payments-industry-b2b-gpir-research-fintechoisis/index.html');
const shared = read('supabase/functions/_shared/gpir-topic-intelligence.mjs');
const browser = read('assets/js/gpir-topic-intelligence.mjs');
const dashboardPath = '/global-b2b-cross-border-money-movement-dashboard-10-07-2026/';
const researchPath = '/global-trade-payments-industry-b2b-gpir-research-fintechoisis/';
assert.equal(shared, browser, 'M44 shared/browser implementation must remain identical');

const menuSection = index.split('aria-label="Global B2B Payments (SME &amp; Trade)"')[1]?.split('</section>')[0]
  || index.split('aria-label="Global B2B Payments (SME & Trade)"')[1]?.split('</section>')[0];
assert.ok(menuSection, 'approved B2B navigation section exists');
assert.equal((menuSection.match(/Global B2B Cross-Border Payments<\/strong>/g) || []).length, 1,
  'one primary dashboard navigation entry');
assert.ok(menuSection.includes('href="' + dashboardPath + '"'));
assert.ok(!menuSection.includes('href="' + researchPath + '"'),
  'research is not a competing primary menu item');
assert.ok(dashboard.includes('href="' + researchPath + '"'), 'dashboard retains related-research link');
assert.ok(dashboard.includes('rel="canonical" href="https://fintechoisis.com' + dashboardPath + '"'));
assert.ok(research.includes('rel="canonical" href="https://fintechoisis.com' + researchPath + '"'));
for (const publication of [dashboard, research]) {
  assert.ok(publication.includes('data-gpir-entitlement="gpir-publication"'), 'existing entitlement remains');
  assert.ok(publication.includes('data-gpir-publication-id='), 'stable publication identity remains');
}
const items = [
  { id: 'VK-GPIR-P-000000000089-3', title: 'Global B2B Cross-Border Payments', kind: 'dashboard', canonicalUrl: dashboardPath },
  { id: 'VK-GPIR-P-000000000021-6', title: 'Global Trade Payments Industry (B2B)', kind: 'research', canonicalUrl: researchPath }
];
const reviews = detectEditorialTopicOverlaps(items);
assert.equal(reviews.length, 1);
assert.equal(reviews[0].classification, 'RELATED_RESEARCH');
assert.equal(reviews[0].action, 'KEEP_CANONICAL_PAGES_LINK_RESEARCH');
assert.equal(reviews[0].destructiveChangeAuthorized, false);
assert.throws(() => assertOwnerApprovalForTopicDestruction(reviews[0]), /REQUIRES_OWNER_APPROVAL/);
assert.throws(() => assertOwnerApprovalForTopicDestruction(reviews[0], {decision:'APPROVED'}), /REQUIRES_OWNER_APPROVAL/);
assert.equal(assertOwnerApprovalForTopicDestruction(reviews[0], {
  decision:'APPROVED', subject: reviews[0].subject, ownerId:'approved-owner', evidenceId:'recorded-decision'
}), true);
assert.equal(detectEditorialTopicOverlaps([{title:'Unrelated content',kind:'dashboard'}]).length, 0);
console.log('M44_B2B_TOPIC_CONSOLIDATION_VERIFIED');
