import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("Trust Centre exposes evidence links and avoids certification claims", async () => {
    const html = await read("pages/trust/index.html");
    const requiredHeadings = [
        "OpenSSF Scorecard",
        "Evidence-based standards alignment register",
        "Journalism Trust Initiative (JTI)",
        "Publication integrity and remaining gaps",
    ];

    for (const heading of requiredHeadings) {
        assert.ok(html.includes(heading), `Missing Trust Centre section: ${heading}`);
    }

    assert.match(html, /Initial assessment configured for owner review; public Scorecard publication is disabled/);
    assert.match(html, /not independent audits, regulatory approvals or certifications/);
    assert.ok((html.match(/<a href=/g) || []).length >= 30);
});

test("shared footer utility adds the Trust Centre link without duplicating it", async () => {
    const script = await read("assets/js/footer-utilities.js");

    assert.match(script, /initializeTrustCentreLink\(\)/);
    assert.match(script, /a\[href="\/pages\/trust\/"\]/);
    assert.match(script, /link\.textContent = "Trust Centre"/);
});

test("Scorecard and assurance workflows keep outputs unpublished", async () => {
    const workflow = await read(".github/workflows/security-integrity.yml");

    assert.match(workflow, /publish_results: false/);
    assert.doesNotMatch(workflow, /publish_results: true/);
    assert.match(workflow, /security-events: write/);
    assert.match(workflow, /fail-on-severity: moderate/);
    assert.match(workflow, /upload-artifact: false/);
    assert.match(workflow, /upload-release-assets: false/);
    assert.match(workflow, /node --test tests\/international-trust-centre\.test\.mjs/);
});
