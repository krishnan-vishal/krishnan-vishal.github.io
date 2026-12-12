import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../assets/js/gpir-visual-contract.js";

const contract = globalThis.GPIRVisualContract;

test("Deterministic graphical classification", () => {
    const cases = [
        ["Fraud and cybersecurity", "risk"],
        ["Payments licensing", "regulation"],
        ["Stablecoins and CBDC", "currency"],
        ["Global B2B payments", "commercial"],
        ["Cross-border payments", "network"],
        ["", "network"]
    ];

    for (const [category, expected] of cases) {
        assert.equal(contract.selectTemplate(category), expected);
    }
});

test("governed taxonomy, substantive context and entities share one weighted contract", () => {
    assert.equal(contract.selectTemplate({
        category: "Payments",
        topicIds: ["digital-currencies-stablecoins"],
        title: "Issuer expands settlement network"
    }), "currency");
    assert.equal(contract.selectTemplate({
        category: "Payments",
        title: "Merchant partnership expands B2B checkout",
        entities: [{ type: "COMPANY", name: "Acquirer" }]
    }), "commercial");
    assert.equal(contract.describe({
        category: "Regulatory",
        summary: "A stablecoin licensing framework"
    }).basis, "GOVERNED_TAXONOMY");
});

test("Graphics remain conceptual and locally hosted", () => {
    const result = contract.describe("Stablecoins");

    assert.equal(result.evidenceType, "CONCEPTUAL");
    assert.equal(result.version, "M44-VISUAL-2");
    assert.equal(result.basis, "GOVERNED_TAXONOMY");
    assert.equal(
        result.asset,
        "/assets/images/intelligence/templates/currency.svg"
    );
});

test("Untrusted categories cannot control asset paths", () => {
    const result = contract.describe("../../external.svg");
    assert.equal(result.template, "network");
    assert.equal(contract.describe({
        category: "Payments",
        source: { name: "Approved publisher", url: "https://example.test/risk.svg" }
    }).template, "network");
});

test("LangGraph, ECharts and every graphical reader surface consume the shared contract", () => {
    const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const graph = read("supabase/functions/_shared/gpir-operational-graph.ts");
    const renderer = read("apps/gpir-cms/scripts/m44-visual-renderer.mjs");
    const alerts = read("assets/js/announcements.js");
    const archive = read("assets/js/supabase-archive.js");
    const smart = read("assets/js/smart-intelligence.mjs");
    const ask = read("assets/js/script.js");

    assert.match(graph, /gpir-visual-contract\.js/);
    assert.match(graph, /selectGraphicalIntelligence/);
    assert.match(renderer, /GPIRVisualContract\.selectTemplate/);
    assert.match(alerts, /GPIRVisualContract\.describe\(record\)/);
    assert.match(archive, /GPIRVisualContract\.describe\(record\)/);
    assert.match(smart, /import '\.\/gpir-visual-contract\.js'/);
    assert.match(smart, /visualDescription\(record\)/);
    assert.match(ask, /gpirVisualDescription\(record\)/);
});


test("contextual visual planning is evidence-gated, bounded and idempotent", async () => {
    const {makePlan}=await import("../apps/gpir-cms/scripts/m44-contextual-visuals.mjs");
    const record={id:"fixture-1",title:"Approved settlement update",status:"GPIR_CLASSIFIED",contentStatus:"SOURCE_VERIFIED",category:"Payments",summary:"Higher funding costs could lead to increased liquidity management expenses for payment providers.",publicationDate:"2026-12-01",source:{name:"Fixture authority",url:"https://example.org/statement"}};
    const first=makePlan([record],[]);
    assert.equal(first.length,1);
    assert.equal(first[0].key,contract.recordKey(record));
    assert.match(first[0].asset,/^\/assets\/images\/intelligence\/contextual\/[a-f0-9]{24}\.svg$/);
    assert.deepEqual(makePlan([record],[{key:first[0].key,asset:first[0].asset}]),[]);
    assert.notEqual(makePlan([{...record,summary:record.summary+" Revised evidence."}],first)[0].asset,first[0].asset);
    assert.equal(makePlan([{...record,contentStatus:"APPROVED_METADATA"},{...record,publicationStatus:"draft"},{...record,dataClass:"STATISTICAL_REFERENCE"}],[]).length,0);
    assert.equal(makePlan(Array.from({length:20},(_,i)=>({...record,id:"fixture-"+i})),[]).length,12);
    assert.equal(contract.recordKey({title:record.title}),"");
});


test("composition selection is evidence-driven and withholds clutter and generic prose",async()=>{
 const {selectComposition}=await import("../apps/gpir-cms/scripts/m44-visual-composition.mjs");
 const base={status:"GPIR_CLASSIFIED",contentStatus:"SOURCE_VERIFIED",source:{name:"Fixture authority"},title:"Liquidity costs",summary:"Higher funding costs could lead to increased liquidity management expenses for payment providers."};
 assert.equal(selectComposition(base).kind,"implication");
 assert.equal(selectComposition({...base,title:"Bank A and Bank B eye 24/7 payments",summary:"Bank A and Bank B are exploring round-the-clock payment services."}).kind,"relationship");
 assert.equal(selectComposition({...base,summary:"Tokenized deposits are bank liabilities whereas stablecoins have a different issuer structure."}).kind,"comparison");
 assert.equal(selectComposition({...base,summary:"Share LinkedIn Facebook Twitter Copy Link. "+base.summary}),null);
 assert.equal(selectComposition({...base,summary:"A source published a general statement about the payments industry."}),null);
 assert.equal(selectComposition({...base,contentStatus:"APPROVED_METADATA"}),null);
 assert.equal(selectComposition({...base,summary:"For financial institutions, this raises questions about fraud prevention spending."}),null);
 assert.equal(selectComposition({...base,summary:"Electrum, unlike a full bitcoin node, uses outside servers to broadcast payments."}),null);
 assert.equal(selectComposition({...base,summary:"A payments firm disclosed the increases in transaction volumes recorded in its audited statements."}),null);
 assert.equal(selectComposition({...base,summary:"By contrast, rather than legacy infrastructure, networks are becoming a distribution layer."}),null);
 const contrasted=selectComposition({...base,summary:"The feature uses Checkout.com to fund accounts all day, rather than relying on transfers tied to business hours."});
 assert.equal(contrasted.caption,"rather than");
 assert.match(contrasted.items[0].text,/Checkout\.com to fund/);
 assert.equal(selectComposition({...base,title:"Bank A and Bank B eye 24/7 payments",summary:"Bank A and Bank B are exploring round-the-clock payment services."}).caption,"eye 24/7 payments");
});


test("visual delivery shares the same synthesis and retries only transient upstream HTTP failures", async () => {
    const server = await import("../scripts/m44/visual-synthesis.mjs");
    const reader = await import("../assets/js/gpir-visual-synthesis.mjs");
    assert.equal(server.selectComposition, reader.selectComposition);
    const {retrievePublicVisualEvidence} = await import("../apps/gpir-cms/scripts/m44-contextual-visuals.mjs");
    let calls = 0;
    const evidence = await retrievePublicVisualEvidence(async () => {
        calls++;
        return calls === 1 ? new Response("", {status:503}) :
            new Response(JSON.stringify({status:"OK",records:[]}),{status:200});
    });
    assert.equal(calls,2);
    assert.deepEqual(evidence.records,[]);
    calls=0;
    await assert.rejects(retrievePublicVisualEvidence(async()=>{calls++;return new Response("",{status:403});}),/PUBLIC_INTELLIGENCE_HTTP_403/);
    assert.equal(calls,1);
    calls=0;
    await assert.rejects(retrievePublicVisualEvidence(async()=>{calls++;return new Response(JSON.stringify({status:"ERROR",records:[]}),{status:200});}),/PUBLIC_INTELLIGENCE_INVALID/);
    assert.equal(calls,1);
});
