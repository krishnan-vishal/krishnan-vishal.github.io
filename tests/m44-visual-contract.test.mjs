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

test("LangGraph, Satori and every graphical reader surface consume the shared contract", () => {
    const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const graph = read("supabase/functions/_shared/gpir-operational-graph.ts");
    const satori = read("apps/gpir-cms/scripts/m44-visual-renderer.mjs");
    const alerts = read("assets/js/announcements.js");
    const archive = read("assets/js/supabase-archive.js");
    const smart = read("assets/js/smart-intelligence.mjs");
    const ask = read("assets/js/script.js");

    assert.match(graph, /gpir-visual-contract\.js/);
    assert.match(graph, /selectGraphicalIntelligence/);
    assert.match(satori, /GPIRVisualContract\.selectTemplate/);
    assert.match(alerts, /GPIRVisualContract\?\.describe\(record\)/);
    assert.match(archive, /GPIRVisualContract\?\.describe\(record\)/);
    assert.match(smart, /import '\.\/gpir-visual-contract\.js'/);
    assert.match(smart, /visualDescription\(record\)/);
    assert.match(ask, /gpirVisualDescription\(record\)/);
});
