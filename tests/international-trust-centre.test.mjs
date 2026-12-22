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

    assert.match(html, /Public assessment publication is owner-authorized and configured for the next default-branch CI run/);
    assert.match(html, /https:\/\/api\.scorecard\.dev\/projects\/github\.com\/krishnan-vishal\/krishnan-vishal\.github\.io\/badge/);
    assert.match(html, /https:\/\/scorecard\.dev\/viewer\/\?uri=github\.com\/krishnan-vishal\/krishnan-vishal\.github\.io/);
    assert.match(html, /not independent audits, regulatory approvals or certifications/);
    assert.ok((html.match(/<a href=/g) || []).length >= 30);
});

test("full-width assurance strip retains evidence and existing footer utilities", async () => {
    const html = await read("index.html");
    const script = await read("assets/js/footer-utilities.js");
    const styles = await read("assets/css/footer.css");
    const premiumStyles = await read("assets/css/gpir-premium-footer.css");

    assert.match(script, /initializeTrustAssuranceSection\(\)/);
    assert.match(script, /initializeTrustAssuranceNavigation\(\)/);
    assert.match(script, /International Trust & Assurance/);
    assert.match(script, /ISO standards alignment/);
    assert.match(script, /GDPR privacy review/);
    assert.match(script, /View OpenSSF Scorecard assessment/);
    assert.match(script, /https:\/\/api\.scorecard\.dev\/projects\/github\.com\/krishnan-vishal\/krishnan-vishal\.github\.io\/badge/);
    assert.match(script, /\/pages\/trust\/#alignment-heading/);
    assert.match(script, /\/pages\/trust\/#data-heading/);
    assert.match(script, /View International Trust Centre evidence/);
    assert.match(script, /OpenSSF Scorecard assessment badge/);
    assert.match(script, /ISO institutional seat: Switzerland/);
    assert.match(script, /GDPR jurisdiction: European Union/);
    assert.match(script, /OpenSSF: US-based Linux Foundation project/);
    assert.match(script, /top\.insertAdjacentElement\("afterend", section\)/);
    assert.match(styles, /min-height:\s*100px/);
    assert.match(styles, /max-width:\s*1150px/);
    assert.match(styles, /max-width:\s*740px/);
    assert.match(premiumStyles, /\.footer-top\{[^}]*align-items:start/s);
    assert.doesNotMatch(premiumStyles, /\.footer-top\{[^}]*align-items:stretch/s);
    assert.doesNotMatch(premiumStyles, /\.back-top\{margin-top:auto/);
    assert.match(html, /gpir-premium-footer\.css\?v=20261222truststrip/);

    for (const existingControl of [
        'id="footer-visitor-count"',
        'id="footer-follower-count"',
        'href="/reader/my-gpir/"',
        'href="/reader/create-account/?returnTo=%2Freader%2Fmy-gpir%2F"',
        'href="/reader/sign-in/?returnTo=%2Freader%2Fmy-gpir%2F"',
        'href="/reader/my-gpir/#plan"',
        'id="footer-currency-select"',
        'id="footer-language-select"',
        'class="back-top"',
    ]) {
        assert.ok(html.includes(existingControl), `Missing existing footer control: ${existingControl}`);
    }
});

test("shared footer utility adds the Trust Centre link without duplicating it", async () => {
    const script = await read("assets/js/footer-utilities.js");

    assert.match(script, /initializeTrustCentreLink\(\)/);
    assert.match(script, /a\[href="\/pages\/trust\/"\]/);
    assert.match(script, /link\.textContent = "Trust Centre"/);
});

test("Scorecard publishes only on the default-branch push with job-scoped OIDC", async () => {
    const workflow = await read(".github/workflows/security-integrity.yml");

    const scorecardJob = workflow.slice(workflow.indexOf("  openssf-scorecard:"), workflow.indexOf("\n  codeql:"));
    assert.match(scorecardJob, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/);
    assert.match(scorecardJob, /id-token: write/);
    assert.match(scorecardJob, /publish_results: true/);
    assert.match(scorecardJob, /fail_on_publish_error: true/);
    assert.match(workflow, /security-events: write/);
    assert.match(workflow, /fail-on-severity: moderate/);
    assert.match(workflow, /upload-artifact: false/);
    assert.match(workflow, /upload-release-assets: false/);
    assert.match(workflow, /node --test tests\/international-trust-centre\.test\.mjs/);
});

test("Smart Intelligence uses the patched ECharts release with subresource integrity", async () => {
    const manifest = JSON.parse(await read("apps/gpir-cms/package.json"));
    const lock = JSON.parse(await read("apps/gpir-cms/package-lock.json"));
    const html = await read("pages/intelligence/smart.html");

    assert.equal(manifest.devDependencies.echarts, "6.1.0");
    assert.equal(lock.packages[""].devDependencies.echarts, "6.1.0");
    assert.equal(lock.packages["node_modules/echarts"].version, "6.1.0");
    assert.match(html, /echarts@6\.1\.0\/dist\/echarts\.min\.js/);
    assert.match(html, /integrity="sha384-C2iskrW\/uPW46KzOjrvJIQo4YkV8lkD\+QS0CrDN18IIPIpT\/g2USu8bTP3nvmIAD"/);
});
