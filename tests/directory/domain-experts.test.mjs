import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { expertError } from '../../apps/gpir-cms/src/lib/domain-expert.mjs';
import { expertDirectory } from '../../supabase/functions/_shared/gpir-expert-directory.mjs';

const id = 'gpir-expert:' + '1'.repeat(32);
const checkedAt = '2026-11-23';
const now = new Date(checkedAt);
const officialBio = { url: 'https://example.org/bio', publisher: 'Employer', checkedAt };
const claim = { text: 'Synthetic claim', source: officialBio };
const review = {
    identity: true, tenure: true, contribution: true, independentEvidence: true,
    publicationClearance: true, ownerApproved: true, releaseThrough: '2027-01-01',
    ownerApprovalReference: 'Fixture approval', sanctionsScreeningScope: 'Fixture clearance'
};
const profile = {
    id, kind: 'gpir-domain-expert', state: 'PUBLIC', name: 'Example Expert', sortKey: 'example expert',
    title: 'Director', employer: 'Employer', jurisdiction: 'Example', officialBio, checkedAt,
    regions: ['Global'], industries: ['Payments'], topics: ['Cards', 'FX', 'Treasury', 'Settlement'],
    summary: { ...claim, text: 'Synthetic profile summary '.repeat(16).trim() },
    career: [{ ...claim, period: '2010–2015' }, { ...claim, period: '2015–2026' }],
    verifiedYears: 16, tenureEvidence: claim, qualifications: [], recognition: [], corrections: [],
    contribution: { ...claim, source: { url: 'https://example.com/evidence', publisher: 'Independent', checkedAt } },
    review
};

test('Guests, unpaid readers and verification failures never query expert rows', async () => {
    for (const access of ['UNAUTHENTICATED', 'DENY', 'ERROR']) {
        const result = await expertDirectory(new URLSearchParams(), access, () => assert.fail('Unauthorized data lookup'));
        assert.deepEqual(result, { access });
    }
});

test('Entitled request passes bounded, parameterized filters', async () => {
    const query = new URLSearchParams({ q: 'Q'.repeat(128), region: 'Global', jurisdiction: 'Switzerland' });
    const payload = await expertDirectory(query, 'ALLOW', async filters => {
        assert.deepEqual(filters, { p_query: 'Q'.repeat(100), p_region: 'Global', p_industry: '', p_topic: '', p_title: '', p_letter: '', p_page: 1, p_jurisdiction: 'Switzerland' });
        return { cards: [], total: 0, jurisdictions: [] };
    });
    assert.equal(payload.access, 'ALLOW');
});

test('Directory pagination is bounded and domain navigation is preserved', async () => {
    await expertDirectory(new URLSearchParams({ page: '99999', topic: 'Cards' }), 'ALLOW', async filters => {
        assert.equal(filters.p_page, 1000);
        assert.equal(filters.p_topic, 'Cards');
        assert.equal(filters.p_jurisdiction, '');
        return { cards: [], total: 0 };
    });
});

test('A candidate requires independent evidence, tenure and current owner approval', () => {
    assert.equal(expertError(id, { ...profile, state: 'REVIEW' }, 'editor', now), null);
    assert.equal(expertError(id, profile, 'admin', now), null);
    assert.ok(expertError(id, profile, 'editor', now));
    assert.ok(expertError(id, { ...profile, contribution: claim }, 'admin', now));
    assert.ok(expertError(id, { ...profile, verifiedYears: 9 }, 'admin', now));
    assert.ok(expertError(id, { ...profile, review: { ...review, ownerApproved: false } }, 'admin', now));
    assert.ok(expertError(id, { ...profile, review: { ...review, releaseThrough: '2026-01-01' } }, 'admin', now));
    assert.ok(expertError(id, { ...profile, portrait: { url: 'javascript:alert(1)' } }, 'admin', now));
    assert.ok(expertError(id, { ...profile, summary: { ...profile.summary, privateNote: 'Withheld' } }, 'admin', now));
    assert.ok(expertError(id, { ...profile, tenureEvidence: { ...profile.tenureEvidence, privateNote: 'Withheld' } }, 'admin', now));
    assert.ok(expertError(id, { ...profile, tenureEvidence: { ...profile.tenureEvidence, source: { ...profile.tenureEvidence.source, privateNote: 'Withheld' } } }, 'admin', now));
});

test('Both Repository menus replace the placeholder and retain Industry Participants', () => {
    for (const page of ['index.html', 'pages/intelligence/index.html']) {
        const markup = readFileSync(page, 'utf8');
        assert.match(markup, /<strong>Directory<\/strong>[\s\S]+?Industry Participants[\s\S]+?href="\/pages\/intelligence\/domain-experts.html"><strong>Domain Experts/);
    }
});


test('Chapter and region menus include Domain Experts alongside Industry Participants', () => {
    for (const page of ['pages/chapters/industry-participants.html', 'pages/regions/africa.html']) {
        const markup = readFileSync(page, 'utf8');
        assert.match(markup, /Industry Participants[^]*?href="\.\.\/\.\.\/pages\/intelligence\/domain-experts\.html"><strong>Domain Experts/);
    }
});

test('Nationality is optional and must have explicit dated public evidence', () => {
    const nationality={code:'GB',label:'British',source:officialBio};
    assert.equal(expertError(id,{...profile,nationality},'admin',now),null);
    for (const invalid of [{code:'GB',label:'British'}, {...nationality,code:'GB/../'}, {...nationality,source:{...officialBio,privateNote:'withheld'}}, {...nationality,source:{...officialBio,checkedAt:'2027-01-01'}}]) {
        assert.ok(expertError(id,{...profile,nationality:invalid},'admin',now));
    }
});
test('Compact overview keeps career detail optional and uses evidence-backed flags', () => {
    const script=readFileSync('assets/js/domain-experts.mjs','utf8');
    assert.match(script,/function nameWithFlag\(/);
    assert.match(script,/card\.nationality/);
    assert.match(script,/function experienceYears\(/);
    assert.match(script,/panel\('Highlights'/);
    assert.doesNotMatch(script.slice(script.indexOf("panel('Overview'"),script.indexOf("panel('Highlights'")),/card\.career/);
});

test('A–Z expert browse reuses the existing bounded RPC and canonical lookup refuses mismatched profiles', async () => {
    await expertDirectory(new URLSearchParams({ letter: 'm', region: 'APAC', page: '2' }), 'ALLOW', async filters => {
        assert.equal(filters.p_letter, 'M');
        assert.equal(filters.p_page, 2);
        assert.equal(filters.p_region, 'APAC');
        return { cards: [], total: 0 };
    });
    await expertDirectory(new URLSearchParams({ profile: id, letter: 'A', region: 'APAC', page: '9' }), 'ALLOW', async filters => {
        assert.equal(filters.p_query, id);
        assert.equal(filters.p_region, '');
        assert.equal(filters.p_letter, '');
        assert.equal(filters.p_page, 1);
        return { cards: [{id}], total: 1 };
    });
    await assert.rejects(expertDirectory(new URLSearchParams({profile:id}), 'ALLOW', async () => ({cards:[{id:'other'}],total:1})));
    assert.equal((await expertDirectory(new URLSearchParams({profile:'invalid'}), 'ALLOW',
        () => assert.fail('Invalid ID reached database'))).total, 0);
});

import { industryDirectory, industryProjection } from '../../supabase/functions/_shared/gpir-industry-directory.mjs';
const institution = (id, name, props = {}) => ({
    source_id: id, source_name: name, source_status: 'GREEN', trust_tier: 'T1',
    country: 'Fixture country', category: 'Central Bank', official_url: 'https://example.org',
    region_tags: ['APAC'], raw_private_field: 'withheld', ...props
});
test('Industry directory never queries registry on denied, guest or error access', async () => {
    for (const access of ['UNAUTHENTICATED','DENY','ERROR'])
        assert.deepEqual(await industryDirectory(new URLSearchParams(), access, () => assert.fail('Unauthorized query')), {access});
});
test('Only GREEN institution identities with safe official sources are projected; duplicates and ambiguities fail closed', () => {
    const cards = industryProjection([
        institution('A','Alpha Bank'), institution('B','Alpha Bank'),
        institution('C','Beta Bank', {official_url:'https://beta.example.org'}),
        institution('D','Candidate', {source_status:'AMBER'}),
        institution('E','News aggregator', {category:'News aggregator'}),
        institution('F','Unsafe', {official_url:'http://example.org'}),
        institution('G','Conflict', {official_url:'https://foo.example.org'}),
        institution('H','Conflict', {official_url:'https://bar.example.org'})
    ]);
    assert.deepEqual(cards.map(x=>x.name),['Alpha Bank','Beta Bank']);
    assert.equal(cards[0].id,'A');
    assert.equal(cards[0].initial,'A');
    assert.equal('raw_private_field' in cards[0],false);
    assert.equal('trust_tier' in cards[0],false);
});
test('Industry filters and exact page counts are server-side, not a full browser table', async () => {
    const rows = Array.from({length:35},(_,i)=>institution('T'+i,'Alpha Bank '+String(i).padStart(2,'0')));
    rows.push(institution('B','Beta Bank', {country:'Another country',region_tags:['GCC']}));
    const result = await industryDirectory(new URLSearchParams({letter:'A',region:'APAC',page:'2'}),'ALLOW',async()=>rows);
    assert.equal(result.total,35);
    assert.equal(result.cards.length,15);
    assert.equal(result.pageSize,20);
    assert.equal(result.cards[0].name,'Alpha Bank 20');
    assert.deepEqual(result.countries,['Another country','Fixture country']);
    assert.deepEqual((await industryDirectory(new URLSearchParams({letter:'B',country:'Another country'}),'ALLOW',async()=>rows)).cards.map(x=>x.name),['Beta Bank']);
});

test('Directory runtime links retain the existing managed routes and do not add a separate public data source',()=>{
    const chapter = readFileSync('assets/js/gpir-protected-publication.mjs','utf8');
    assert.match(chapter,/publication\.identity === 'VK-GPIR-P-000000000020-8'/);
    assert.match(chapter,/\/pages\/intelligence\/trusted-source-network\.html\?view=industry/);
    const shell = readFileSync('pages/intelligence/trusted-source-network.html','utf8');
    assert.match(shell,/id="industry-directory"[^>]*hidden/);
    const entry = readFileSync('assets/js/gpir-directory-entry.mjs','utf8');
    assert.match(entry,/gpir-fintech-source-network\.mjs\?v=20261123access/);
    const edge = readFileSync('supabase/functions/gpir-source-directory/index.ts','utf8');
    assert.match(edge,/!fintech && !experts && !industry/);
    assert.match(edge,/source_status: 'eq.GREEN'/);
    assert.match(edge,/MCP_GATEWAY_REQUIRED/);
    const migration=readFileSync('supabase/migrations/20261228090000_gpir_expert_canonical_lookup.sql','utf8');
    assert.match(migration,/release_through >= current_date/);
    assert.match(migration,/and id = p_query/);
    assert.doesNotMatch(migration,/grant\s+execute/i);
});

import { calculateExpertTenure } from '../../apps/gpir-cms/src/lib/domain-expert.mjs';
test('Structured expert tenure merges overlapping employment, refuses future/unknown dates, and never waives clearance', () => {
    const periods = [
        {start:'2008-01-01',endExclusive:'2020-01-01',source:officialBio},
        {start:'2016-01-01',endExclusive:'2024-01-01',source:officialBio}
    ];
    assert.equal(calculateExpertTenure(periods,checkedAt).completedYears,16);
    assert.equal(expertError(id,{...profile,tenurePeriods:periods},'admin',now),null);
    assert.ok(expertError(id,{...profile,tenurePeriods:periods,verifiedYears:20},'admin',now));
    assert.ok(expertError(id,{...profile,tenurePeriods:periods,review:{...review,ownerApproved:false}},'admin',now));
    assert.throws(()=>calculateExpertTenure([{...periods[0],endExclusive:'2028-01-01'}],checkedAt));
    assert.throws(()=>calculateExpertTenure([{...periods[0],start:'2008'}],checkedAt));
});

test('The entitled reader adapter preserves the exact sourced badge fields through the current eight-parameter RPC', async () => {
    const card = {id, name:'Example Expert', verifiedYears:26, nationality:{code:'CH',label:'Swiss',source:officialBio},
        portrait:{url:'https://example.org/portrait.jpg',identityConfirmed:true,reuseLicense:'Fixture license'}};
    const payload=await expertDirectory(new URLSearchParams({region:'SEPA / Europe / UK',jurisdiction:'Switzerland'}),'ALLOW',async filters=>{
        assert.equal(Object.keys(filters).length,8);
        assert.equal(filters.p_jurisdiction,'Switzerland');
        return {cards:[card],total:1,jurisdictions:['Switzerland']};
    });
    assert.deepEqual(payload.cards,[card]);
});
test('Regional, alphabetical and individual badges share the same compact identity and verified flag treatment',()=>{
    const script=readFileSync('assets/js/domain-experts.mjs','utf8');
    const css=readFileSync('assets/css/domain-experts.css','utf8');
    assert.match(script,/badgeCopy\(p, element\('strong'\)\)/);
    assert.match(script,/badgeCopy\(card, heading\)/);
    assert.match(script,/years \+ ' years of verified experience'/);
    assert.match(script,/\(card\.topics \|\| \[\]\)\.slice\(0, 3\)/);
    assert.match(script,/flag\.src='\/assets\/icons\/flags\/'\+nationality\.code\.toLowerCase\(\)\+'\.svg'/);
    assert.match(css,/\.region-card\.has-people > ul \{\s*grid-template-columns:minmax\(0,1fr\)/);
    assert.match(css,/\.expert-badge-experience \{color:#087339/);
});
