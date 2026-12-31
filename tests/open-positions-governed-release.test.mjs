import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import { reconcileVacancies } from '../scripts/reconcile-open-positions.mjs';
import { validVacancyCatalogue, vacancyItemPlan, vacancyPublicationRows } from '../apps/gpir-cms/src/release/vacancy-catalogue.mjs';
import { acquireVacancyCycle } from '../supabase/functions/_shared/gpir-open-positions-cycle.mjs';
import { vacancyRegisters } from '../supabase/functions/_shared/gpir-open-positions-register-config.mjs';
import { discoverVacancyRegulators } from '../supabase/functions/_shared/gpir-open-positions-regulators.mjs';
const env={SUPABASE_URL:'https://qlnvhfapctcpzqyuhhth.supabase.co',SUPABASE_SERVICE_ROLE_KEY:'sb_secret_fixture',
    PAYLOAD_PUBLIC_SERVER_URL:'https://gpir-payload-cms.fixture.workers.dev',PAYLOAD_RELEASE_API_KEY:'fixture',
    GPIR_BCP_READ_SECRET:'fixture-read-secret-000000000000000000000'};
const p={kind:'gpir-vacancy-catalogue',editionId:'11111111-1111-4111-8111-111111111111',generation:'2',accessClass:'ENTITLED',records:[]};
const stable=v=>Array.isArray(v)?v.map(stable):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const body=JSON.stringify(stable(p));
const digest=createHash('sha256').update(body).digest('hex');
const receipt={editionId:p.editionId,generation:p.generation,digest,recordCount:0};
const signed={status:'BCP_SECONDARY_VACANCY_VERIFIED',...receipt,publication:p,itemReceipts:[],integrity:{sha256:digest,signature:createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(body).digest('hex')}};
function scenario({unchanged=false,missing=false,denied=false,tampered=false,regulatorDiscovery=null}={}){
    const calls=[];let reads=0;
    const fetchImpl=async(url,init)=>{
        const v=JSON.parse(init.body);
        if(url.includes('/functions/v1/')){
            calls.push('acquire');assert.deepEqual(v,{open_positions_action:'cycle'});
            return Response.json({status:'NOT_DUE',regulatorDiscovery});
        }
        if(url.includes('/bcp/read')){
            calls.push('read');reads++;
            if(denied)return Response.json({}, {status:401});
            if(missing&&reads===1)return Response.json({error:'BCP_RECORD_UNAVAILABLE'},{status:404});
            return Response.json(tampered?{...signed,integrity:{...signed.integrity,signature:'0'.repeat(64)}}:signed);
        }
        if(v.action==='vacancy-prepare'){
            calls.push(v.recover?'recover':'prepare');
            return Response.json({status:unchanged&&!v.recover?'UNCHANGED':'MIRRORED_PENDING_ACTIVATION',...receipt});
        }
        if(v.action==='vacancy-activate'){calls.push('activate');return Response.json({status:'VERIFIED',...receipt});}
        throw Error('Unexpected call');
    };
    return {calls,fetchImpl};
}
test('new release cannot activate before independent read-secret signature verification', async()=>{
    const s=scenario();assert.equal((await reconcileVacancies(env,s.fetchImpl)).status,'VERIFIED');
    assert.deepEqual(s.calls,['acquire','prepare','read','activate']);
});
test('unchanged editions do not relay again', async()=>{
    const s=scenario({unchanged:true});assert.equal((await reconcileVacancies(env,s.fetchImpl)).relayAttempts,0);
    assert.deepEqual(s.calls,['acquire','prepare','read']);
});

test('master-only transition compacts an unchanged edition after signed independent storage readback', async () => {
    const calls = [];
    let legacy = 2;
    const storage = () => ({ mode: 'MASTER', masterBodies: 1, legacyBodies: legacy });
    const proof = value => {
        const body = JSON.stringify(stable({ editionId: p.editionId, generation: p.generation, digest, storage: value }));
        return { sha256: createHash('sha256').update(body).digest('hex'),
            signature: createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(body).digest('hex') };
    };
    const run = tamper => reconcileVacancies(env, async (url, options) => {
        const input = JSON.parse(options.body);
        if (url.includes('/functions/v1/')) return Response.json({ status: 'NOT_DUE' });
        if (url.includes('/bcp/read')) {
            calls.push('independent-read');
            const value = storage();
            const storageIntegrity = proof(value);
            if (tamper) storageIntegrity.signature = '0'.repeat(64);
            return Response.json({ ...signed, storage: value, storageIntegrity });
        }
        calls.push(input.action);
        if (input.action === 'vacancy-prepare') return Response.json({ ...receipt, status: 'UNCHANGED', storage: storage() });
        assert.equal(input.compact, true);
        assert.equal(input.digest, digest);
        legacy = 0;
        return Response.json({ ...receipt, status: 'VERIFIED', storage: storage() });
    });
    await assert.rejects(run(true), /VACANCY_SECONDARY_STORAGE_RECEIPT_INVALID/);
    assert.deepEqual(calls.splice(0), ['vacancy-prepare', 'independent-read']);
    const migrated = await run(false);
    assert.equal(migrated.relayAttempts, 0);
    assert.equal(migrated.storage.primary.legacyBodies, 0);
    assert.equal(migrated.storage.secondary.legacyBodies, 0);
    assert.deepEqual(calls.splice(0), ['vacancy-prepare', 'independent-read', 'vacancy-activate', 'independent-read']);
    assert.equal((await run(false)).status, 'RETAINED_UNCHANGED');
    assert.deepEqual(calls, ['vacancy-prepare', 'independent-read']);
});

test('M40 accepts distinct configured registers and refuses a changed official URL', async () => {
    const ids = ['kw-cbk', 'sg-mas-payments', 'au-austrac-networks'];
    const regulatorDiscovery = ids.map(id => {
        const source = vacancyRegisters.find(entry => entry.id === id);
        return { id, regulator: source.regulator, countryCode: source.countryCode,
            register: source.url, scope: source.scope, status: 'DISCOVERED',
            employers: [{ employer: 'Synthetic evidence only' }] };
    });
    const run = (reports) => reconcileVacancies(env, scenario({ unchanged: true, regulatorDiscovery: reports }).fetchImpl);
    assert.deepEqual((await run(regulatorDiscovery)).regulatorCoverage.map(entry => entry.id), ids);
    await assert.rejects(run([...regulatorDiscovery, regulatorDiscovery[0]]), /VACANCY_REGULATOR_RECEIPT_INVALID/);
    await assert.rejects(run([{ ...regulatorDiscovery[0], register: 'https://other.example.test/' }]), /VACANCY_REGULATOR_RECEIPT_INVALID/);
});

test('matched reviewed sources persist through Core even with zero jobs, while inaccessible sources stay withheld', async () => {
    const register = vacancyRegisters.find(entry => entry.id === 'sg-mas-payments');
    const source = name => ({
        sourceId: 'workable-' + name, publisher: name, site: name, sourceType: 'OFFICIAL_EMPLOYER',
        paymentScope: 'PAYMENTS', adapter: 'workable-public-v1', approved: false, enabled: false,
        completeSnapshot: false, employerNames: [name],
        feedUrl: 'https://apply.workable.com/api/v1/widget/accounts/' + name + '?details=true',
        sourceHosts: ['apply.workable.com'], applicationHosts: ['apply.workable.com'],
        regulatoryQualification: { autoPromote: true, registerId: register.id, legalName: name,
            classification: 'Major Payment Institution' }
    });
    const sources = ['empty', 'offline', 'unmatched'].map(source);
    let persisted = [];
    let due = true;
    let staged;
    const requests = [];
    const run = () => acquireVacancyCycle({
        sources, prioritySourceIds: ['workable-offline'], countryRegistry: [],
        rpc: async (name, args) => {
            if (name === 'gpir_open_positions_cycle_state') return { generation: '1', sourceConfig: persisted,
                schedule: { discoverDue: due, validateDue: due }, active: [] };
            assert.equal(name, 'gpir_open_positions_decide_cycle');
            assert.deepEqual(args.p_approved_sources, staged.sources);
            persisted = staged.sources;
            return { status: 'APPROVED', accessClass: 'ENTITLED', rawDigest: 'a'.repeat(64) };
        },
        stage: async batch => {
            staged = batch;
            return 'a'.repeat(36);
        },
        fetchImpl: async url => {
            requests.push(url);
            return url.includes('/empty?') ? Response.json({ name: 'empty', jobs: [] }) : new Response(null, { status: 503 });
        },
        discoverRegulator: async () => [{ id: register.id, register: register.url, countryCode: register.countryCode,
            scope: register.scope, status: 'DISCOVERED', employers: ['empty', 'offline'].map(employer =>
                ({ employer, classification: 'Major Payment Institution' })) }]
    });
    const accepted = await run();
    assert.deepEqual(accepted.qualification, { matched: 2, promoted: 1, verifiedEmpty: 1, unavailable: 1 });
    assert.deepEqual(accepted.verifiedEmptySources, ['workable-empty']);
    assert.deepEqual(persisted.map(item => item.sourceId), ['workable-empty']);
    assert.equal(staged.listings.length, 0);
    assert.equal(requests.length, 2);
    assert.ok(requests[0].includes('/offline?'), 'prioritized review is fetched first');
    due = false;
    assert.equal((await run()).status, 'NOT_DUE');
    assert.equal(requests.length, 2);
});
test('only explicit missing edition is recoverable; wrong auth or signature never activates',async()=>{
    const s=scenario({unchanged:true,missing:true});assert.equal((await reconcileVacancies(env,s.fetchImpl)).status,'VERIFIED');
    assert.deepEqual(s.calls,['acquire','prepare','read','recover','read','activate']);
    for(const options of [{unchanged:true,denied:true},{tampered:true}]){
        const f=scenario(options);await assert.rejects(reconcileVacancies(env,f.fetchImpl),/VACANCY_SECONDARY/);
        assert.deepEqual(f.calls,['acquire','prepare','read']);
    }
});
test('catalogue rejects public or duplicate vacancy identities',()=>{
    const r={id:'fixture:1',dedupeKey:'fixture:1',requisitionId:'1',title:'Fixture',employer:'Fixture',skills:[],status:'ACTIVE',
        accessClass:'ENTITLED',source:{sourceId:'fixture',url:'https://example.test/source',evidence:'Fixture',postedAt:'2026-12-23'},
        applicationUrl:'https://example.test/apply',firstPublishedAt:'2026-12-23T00:00:00Z',expiresAt:'2027-01-06T00:00:00Z',lastVerifiedAt:'2026-12-23T00:00:00Z'};
    assert.equal(validVacancyCatalogue({...p,records:[r]}),true);
    assert.equal(validVacancyCatalogue({...p,records:[r,r]}),false);
    assert.equal(validVacancyCatalogue({...p,records:[{...r,accessClass:'PUBLIC'}]}),false);
});
test('not due: no source requests, no raw writes and no Core mutation', async()=>{
    let calls=0;
    const result=await acquireVacancyCycle({sources:[],countryRegistry:[],rpc:async(name)=>{calls++;assert.equal(name,'gpir_open_positions_cycle_state');
        return {generation:'2',sourceChanged:false,schedule:{discoverDue:false,validateDue:false},active:[],hasExpired:false};},
        stage:()=>assert.fail('RAW write'),fetchImpl:()=>assert.fail('source request')});
    assert.equal(result.status,'NOT_DUE');assert.equal(calls,1);
});


test('individual current-only publications have stable identities, distinct signed digests and delta retirement',()=>{
    const record=id=>({id:'fixture:'+id,dedupeKey:'fixture:'+id,requisitionId:id,title:'Synthetic '+id,employer:'Fixture',skills:[],status:'ACTIVE',accessClass:'ENTITLED',source:{sourceId:'fixture',url:'https://example.test/source',evidence:'Fixture',postedAt:'2026-12-23'},applicationUrl:'https://example.test/apply',firstPublishedAt:'2026-12-23T00:00:00Z',expiresAt:'2027-01-06T00:00:00Z',lastVerifiedAt:'2026-12-23T00:00:00Z'});
    for(const namespace of ['primary','secondary']){
        const initial={...p,records:[record('a'),record('b')]};
        const plan=vacancyItemPlan(initial,namespace,[]);
        assert.equal(plan.changes.length,2);
        assert.notEqual(plan.target[0].key,plan.target[1].key);
        const rows=plan.target.map(item=>({source_record_key:item.key,source_hash:item.digest,source_payload:item.publication}));
        assert.equal(vacancyItemPlan({...initial,generation:'3'},namespace,rows).complete,true);
        const next={...initial,records:[{...record('a'),title:'Updated fixture'},record('c')]};
        const change=vacancyItemPlan(next,namespace,rows);
        assert.equal(change.changes.length,2);
        assert.deepEqual(change.retire,[plan.target[1].key]);
        assert.equal(change.target[0].key,plan.target[0].key);
        assert.notEqual(change.target[0].digest,plan.target[0].digest);
        assert.throws(()=>vacancyItemPlan(next,namespace,[{...rows[0],source_hash:'0'.repeat(64)}]),/INTEGRITY/);
    }
});

test('independent receipt rejects missing or forged individual signature',async()=>{
    const record={id:'fixture:1',dedupeKey:'fixture:1',requisitionId:'1',title:'Synthetic fixture',employer:'Fixture',skills:[],status:'ACTIVE',accessClass:'ENTITLED',source:{sourceId:'fixture',url:'https://example.test/source',evidence:'Fixture',postedAt:'2026-12-23'},applicationUrl:'https://example.test/apply',firstPublishedAt:'2026-12-23T00:00:00Z',expiresAt:'2027-01-06T00:00:00Z',lastVerifiedAt:'2026-12-23T00:00:00Z'};
    const pkg={...p,records:[record]},body=JSON.stringify(stable(pkg)),digest=createHash('sha256').update(body).digest('hex');
    const common={editionId:pkg.editionId,generation:pkg.generation,digest,recordCount:1};
    const [item]=vacancyPublicationRows(pkg,'secondary');
    const sig=createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(JSON.stringify(stable(item.publication))).digest('hex');
    const good={publicationId:item.publication.publicationId,digest:item.digest,signature:sig};
    for(const itemReceipts of [[good],[],[{...good,signature:'0'.repeat(64)}]]){
        let activation=0;
        const fetchImpl=async(url,init)=>{
            const request=JSON.parse(init.body);
            if(url.includes('/functions/v1/'))return Response.json({status:'NOT_DUE'});
            if(url.includes('/bcp/read'))return Response.json({...common,status:'BCP_SECONDARY_VACANCY_VERIFIED',publication:pkg,itemReceipts,
                integrity:{sha256:digest,signature:createHmac('sha256',env.GPIR_BCP_READ_SECRET).update(body).digest('hex')}});
            if(request.action==='vacancy-prepare')return Response.json({...common,status:'MIRRORED_PENDING_ACTIVATION'});
            activation++;return Response.json({...common,status:'VERIFIED'});
        };
        if(itemReceipts[0]===good){assert.equal((await reconcileVacancies(env,fetchImpl)).status,'VERIFIED');assert.equal(activation,1);}
        else{await assert.rejects(reconcileVacancies(env,fetchImpl),/VACANCY_SECONDARY_ITEM/);assert.equal(activation,0);}
    }
});

test('partial employer failure is scoped and never treated as a confirmed vacancy closure',async()=>{
    const now=new Date('2026-12-24T10:00:00Z');
    const source=id=>({sourceId:'workable-'+id,publisher:id,site:id,sourceType:'OFFICIAL_EMPLOYER',paymentScope:'PAYMENTS',adapter:'workable-public-v1',approved:true,enabled:true,completeSnapshot:true,employerNames:[id],feedUrl:'https://apply.workable.com/api/v1/widget/accounts/'+id+'?details=true',sourceHosts:['www.workable.com','apply.workable.com'],applicationHosts:['apply.workable.com']});
    const bad=source('unavailable'),good=source('verified');
    let staged;
    const result=await acquireVacancyCycle({sources:[bad,good],countryRegistry:[{countryCode:'AE',country:'United Arab Emirates',region:'GCC'}],now,
        rpc:async(name,args)=>{
            if(name==='gpir_open_positions_cycle_state')return {generation:'1',sourceChanged:true,schedule:{},active:[{dedupeKey:bad.sourceId+':ABCDE12345',source:{sourceId:bad.sourceId}}]};
            assert.equal(name,'gpir_open_positions_decide_cycle');
            assert.deepEqual(staged.unavailableSources,[bad.sourceId]);assert.deepEqual(staged.retirements,[]);assert.equal(staged.listings.length,1);
            return {status:'APPROVED',accessClass:'ENTITLED',rawDigest:'a'.repeat(64),generation:'2',accepted:1,retired:0,expired:0,unavailableSources:staged.unavailableSources};
        },
        stage:async batch=>{staged=batch;return '11111111-1111-4111-8111-111111111111';},
        fetchImpl:async url=>{
            if(url===bad.feedUrl)throw Error('unavailable transport');
            assert.equal(url,good.feedUrl);
            return Response.json({name:good.publisher,jobs:[{title:'Payments Manager',shortcode:'ABCDE12346',country:'United Arab Emirates',published_on:'2026-12-23',url:'https://apply.workable.com/verified/j/ABCDE12346/apply',application_url:'https://apply.workable.com/verified/j/ABCDE12346'}]});
        }});
    assert.equal(result.status,'CORE_APPROVED');assert.deepEqual(result.unavailableSources,[bad.sourceId]);
});

test('acquisition failure diagnostics are allowlisted; upstream error content cannot leak',async()=>{
    for(const [error,expected] of [['VACANCY_RAW_STAGE_WITHHELD','VACANCY_RAW_STAGE_WITHHELD'],['untrusted upstream diagnostic','VACANCY_ACQUISITION_WITHHELD']]){
        await assert.rejects(reconcileVacancies(env,async()=>Response.json({error},{status:503})),new RegExp(expected));
    }
});


test('regulator employer names decode one layer without interpreting newly exposed entities', async () => {
    const register = vacancyRegisters.find(profile => profile.format === 'cbk-html');
    const rows = [
        'Alpha&amp;Beta&nbsp;Exchange',
        'Gamma&amp;nbsp;Exchange',
        'Delta&amp;#160;Exchange',
    ];
    const html = rows.map((name, i) =>
        '<div class="list-item list-office"><h4><span class="counter">' + (i + 1) +
        '.</span>' + name + '</h4><ul></ul></div>').join('');
    const reports = await discoverVacancyRegulators(async url => url === register.url
        ? new Response(html, {headers: {'content-type': 'text/html'}})
        : new Response(null, {status: 404}));
    const report = reports.find(entry => entry.id === register.id);
    assert.equal(report.status, 'DISCOVERED');
    assert.deepEqual(report.employers.map(entry => entry.employer), [
        'Alpha&Beta Exchange', 'Gamma&nbsp;Exchange', 'Delta&#160;Exchange',
    ]);
});
