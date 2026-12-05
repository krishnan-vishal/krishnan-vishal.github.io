import test from "node:test";
import assert from "node:assert/strict";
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

test("Graphics remain conceptual and locally hosted", () => {
    const result = contract.describe("Stablecoins");

    assert.equal(result.evidenceType, "CONCEPTUAL");
    assert.equal(result.version, "M44-VISUAL-1");
    assert.equal(
        result.asset,
        "/assets/images/intelligence/templates/currency.svg"
    );
});

test("Untrusted categories cannot control asset paths", () => {
    const result = contract.describe("../../external.svg");
    assert.equal(result.template, "network");
});