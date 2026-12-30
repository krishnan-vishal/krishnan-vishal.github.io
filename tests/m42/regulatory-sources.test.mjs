import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
    assertOfficialSourceUrl,
    lifecycleForTimestamp,
    ofacDeltaUrl,
    parseFatfStatement,
    parseOfacDelta,
    parseOfacRecentActions,
    parseOfacSnapshotMetadata,
    validateBackfillWindow,
    validateFatfSnapshot
} from "../../supabase/functions/_shared/gpir-regulatory-sources.mjs";

test("official source allowlists reject lookalike and non-HTTPS URLs", () => {
    assert.equal(assertOfficialSourceUrl("https://ofac.treasury.gov/recent-actions", "OFAC"),
        "https://ofac.treasury.gov/recent-actions");
    assert.throws(() => assertOfficialSourceUrl("https://ofac.treasury.gov.evil.example/x", "OFAC"),
        /UNAPPROVED_SOURCE_URL/);
    assert.throws(() => assertOfficialSourceUrl("http://www.fatf-gafi.org/x", "FATF"),
        /UNAPPROVED_SOURCE_URL/);
});

test("OFAC current snapshot metadata is never emitted as historical events", () => {
    const metadata = parseOfacSnapshotMetadata(
        '<sdnList><publshInformation><Publish_Date>11/18/2026</Publish_Date><Record_Count>2</Record_Count></publshInformation><sdnEntry/><sdnEntry/></sdnList>',
        "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML"
    );
    assert.equal(metadata.documentKind, "CURRENT_FULL_SNAPSHOT");
    assert.equal(metadata.recordCount, 2);
    assert.equal(metadata.historicalProof, false);
    assert.equal(metadata.eventCount, 0);
    assert.equal("events" in metadata, false);
});

test("OFAC delta actions preserve additions, removals and amendments", () => {
    const xml = '<Delta>' +
        '<DistinctParty action="add"><FixedRef>123</FixedRef><FormattedFullName>Example Entity</FormattedFullName><SanctionsProgram>TEST</SanctionsProgram></DistinctParty>' +
        '<DistinctParty action="remove"><FixedRef>456</FixedRef><FormattedFullName>Removed Entity</FormattedFullName></DistinctParty>' +
        '<DistinctParty action="update"><FixedRef>789</FixedRef><FormattedFullName>Changed Entity</FormattedFullName></DistinctParty>' +
        '</Delta>';
    const rows = parseOfacDelta(xml, {
        sourceUrl: "https://sanctionslistservice.ofac.treas.gov/api/download/delta?filename=DeltaArchive%2F2026-11-18_delta.xml",
        publishedDate: "2026-11-18T15:30:00Z"
    });
    assert.deepEqual(rows.map(row => row.action), ["ADDED", "REMOVED", "AMENDED"]);
    assert(rows.every(row => row.currentSnapshotProof === false));
});

test("OFAC recent actions retain date-only precision instead of inventing a time", () => {
    const rows = parseOfacRecentActions(
        '<article><a href="/recent-actions/20261118_44">Counter Terrorism Designations</a><time>November 18, 2026</time></article>'
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].publicationDate, "2026-11-18");
    assert.equal(rows[0].exactTimestamp, null);
    assert.equal(rows[0].timePrecision, "DATE_ONLY");
});

test("FATF official designations remain separate from GPIR analytical risk and OFAC exposure", () => {
    const rows = parseFatfStatement(
        '<html><body><p>Financial Action Task Force (FATF)</p><p>30 October 2026</p>' +
        '<h3>Angola</h3><h3>Kenya</h3><h3>Viet Nam</h3></body></html>',
        {
            sourceUrl: "https://www.fatf-gafi.org/en/publications/High-risk-and-other-monitored-jurisdictions/increased-monitoring-october-2026.html",
            designation: "FATF_INCREASED_MONITORING",
            publicationDate: "2026-10-30"
        }
    );
    assert.deepEqual(rows.map(row => row.countryCode), ["AGO", "KEN", "VNM"]);
    assert(rows.every(row => row.gpirAnalyticalRisk === "UNRATED"));
    assert(rows.every(row => row.ofacJurisdictionSanctioned === null));
    assert(rows.every(row => row.ofacExposureStatus === "NOT_ASSESSED"));
});

test("backfill is bounded, restartable by window and date-addressed", () => {
    assert.deepEqual(validateBackfillWindow("2026-10-01", "2026-11-01"), {
        from: "2026-10-01T00:00:00.000Z",
        to: "2026-11-01T00:00:00.000Z",
        days: 31
    });
    assert.throws(() => validateBackfillWindow("2026-01-01", "2026-03-01"), /TOO_LARGE/);
    assert.match(ofacDeltaUrl("2026-11-18"), /DeltaArchive%2F2026-11-18_delta\.xml$/);
});

test("12-hour lifecycle never treats missing or date-only timestamps as live", () => {
    const now = Date.parse("2026-11-19T12:00:00Z");
    assert.equal(lifecycleForTimestamp("2026-11-19T06:00:00Z", now), "LIVE_12_HOUR");
    assert.equal(lifecycleForTimestamp("2026-11-18T23:00:00Z", now), "ARCHIVED");
    assert.equal(lifecycleForTimestamp(null, now), "HISTORICAL_DATE_ONLY");
});


test("country monitor uses the existing 150+ country registry, bounded pagination, flags and contextual ASK", async () => {
    const registry = JSON.parse(await readFile(new URL("../../assets/data/fx/country-currency-registry.json", import.meta.url), "utf8"));
    const script = await readFile(new URL("../../assets/js/country-risk-monitor.js", import.meta.url), "utf8");
    const page = await readFile(new URL("../../pages/risk/global-country-risk-monitor.html", import.meta.url), "utf8");
    const dashboard = await readFile(new URL("../../reader/my-gpir/index.html", import.meta.url), "utf8");
    assert(registry.countries.length >= 150);
    assert.match(script, /PAGE_SIZE = 24/);
    assert.match(script, /assets\/icons\/flags/);
    assert.match(script, /contextualAskQuery/);
    assert.match(script, /summarizeGovernedAsk/);
    assert.match(page, /data-risk-prev/);
    assert.match(page, /OFAC Sanctions Intelligence/);
    assert.match(page, /FATF Intelligence/);
    assert.match(dashboard, /Open regulatory Smart Card/);
});


test("FATF parser excludes jurisdictions in the official no-longer-monitored section", () => {
    const rows = parseFatfStatement(
        '<p>Financial Action Task Force</p><p>30 October 2026</p>' +
        '<h3>Angola</h3><h3>Kenya</h3>' +
        '<h4>Jurisdictions No Longer subject to Increased Monitoring By The FATF</h4>' +
        '<h3>Bulgaria</h3>',
        {
            sourceUrl: "https://www.fatf-gafi.org/en/publications/High-risk-and-other-monitored-jurisdictions/increased-monitoring-october-2026.html",
            designation: "FATF_INCREASED_MONITORING",
            publicationDate: "2026-10-30"
        }
    );
    assert.deepEqual(rows.map(row => row.countryCode), ["AGO", "KEN"]);
});

test("FATF snapshot validation requires both designations on one publication date", () => {
    const high = [{ countryCode: "IRN", officialDesignation: "FATF_CALL_FOR_ACTION" }];
    const grey = [{ countryCode: "KEN", officialDesignation: "FATF_INCREASED_MONITORING" }];
    const snapshot = validateFatfSnapshot([
        { designation: "FATF_CALL_FOR_ACTION", publicationDate: "2026-10-30", rows: high },
        { designation: "FATF_INCREASED_MONITORING", publicationDate: "2026-10-30", rows: grey }
    ]);
    assert.equal(snapshot.rows.length, 2);
    assert.throws(() => validateFatfSnapshot([
        { designation: "FATF_CALL_FOR_ACTION", publicationDate: "2026-10-30", rows: high }
    ]), /INCOMPLETE/);
});

test('regulatory download redirects are confined to the verified authority paths', async () => {
    const { regulatoryRedirect, OFAC_EXPORT_BASE, UNSC_XML_URL } = await import('../../supabase/functions/_shared/gpir-regulatory-sources.mjs');
    const s3 = 'https://wc2h-sls-prod-public-published.s3.us-gov-west-1.amazonaws.com';
    const un = 'https://unsolprodfiles.blob.core.windows.net/publiclegacyxmlfiles/EN/';
    assert.equal(regulatoryRedirect(s3 + '/Published/version/SDN.XML', OFAC_EXPORT_BASE + 'SDN.XML', 'OFAC'), s3 + '/Published/version/SDN.XML');
    assert.throws(() => regulatoryRedirect(s3 + '/Published/version/other.xml', OFAC_EXPORT_BASE + 'SDN.XML', 'OFAC'));
    assert.throws(() => regulatoryRedirect('https://example.com/SDN.XML', OFAC_EXPORT_BASE + 'SDN.XML', 'OFAC'));
    assert.equal(regulatoryRedirect(un + 'consolidatedLegacyByNAME.xml', UNSC_XML_URL, 'UNSC'), un + 'consolidatedLegacyByNAME.xml');
    assert.throws(() => regulatoryRedirect(un + 'other.xml', UNSC_XML_URL, 'UNSC'));
});

test('UN sanctions snapshot requires a date and both listing classes', async () => {
    const { parseUnscSnapshot } = await import('../../supabase/functions/_shared/gpir-regulatory-sources.mjs');
    const xml = '<CONSOLIDATED_LIST dateGenerated="2026-11-20T00:00:00Z"><INDIVIDUALS><INDIVIDUAL></INDIVIDUAL></INDIVIDUALS><ENTITIES><ENTITY></ENTITY></ENTITIES></CONSOLIDATED_LIST>';
    assert.deepEqual(parseUnscSnapshot(xml), { individuals: 1, entities: 1, publicationDate: '2026-11-20' });
    assert.throws(() => parseUnscSnapshot(xml.replace('<ENTITY></ENTITY>', '')));
    assert.throws(() => parseUnscSnapshot('<!DOCTYPE test>' + xml));
});

test('OFAC recent actions derive each date from its official action URL', () => {
    const html = '<a href="/recent-actions/20261120">First action</a> November 20, 2026' +
        '<a href="/recent-actions/20261119">Second action</a> November 19, 2026' +
        '<a href="/recent-actions/20260231">Invalid date</a>';
    assert.deepEqual(parseOfacRecentActions(html).map(row => row.publicationDate), ['2026-11-20', '2026-11-19']);
});

test('regulatory publication keeps only approved topics within a mixed notice', async () => {
    const { regulatoryPublicationTitle } = await import('../../supabase/functions/_shared/gpir-regulatory-sources.mjs');
    assert.equal(regulatoryPublicationTitle('Illicit drugs general license; Russia-related general license; Banking sanctions update'), 'Russia-related general license; Banking sanctions update');
    assert.equal(regulatoryPublicationTitle('Migration statistics; New diaspora remittance protections'), 'New diaspora remittance protections');
    assert.equal(regulatoryPublicationTitle('Cultural exchange announcement'), '');
});

test("expert current screening compares primary names and aliases and fails closed for incomplete lists", async () => {
    const { screenExpertSnapshot } = await import("../../supabase/functions/_shared/gpir-regulatory-sources.mjs");
    const url = "https://sanctionslistservice.ofac.treas.gov/api/PublicationPreview/exports/SDN.XML";
    const xml = '<sdnList><publshInformation><Publish_Date>12/20/2026</Publish_Date><Record_Count>2</Record_Count></publshInformation>' +
        '<sdnEntry><firstName>Alex</firstName><lastName>Smith</lastName><akaList><aka><firstName>René</firstName><lastName>Martin</lastName></aka></akaList></sdnEntry>' +
        '<sdnEntry><lastName>Example Corporation</lastName></sdnEntry></sdnList>';
    const receipt = screenExpertSnapshot(xml, "OFAC", url, ["Rene A. Martin", "Alice Othername", "A Smith"]);
    assert.equal(receipt.recordCount, 2);
    assert.deepEqual(receipt.results.map(r => r.result), ["POSSIBLE_MATCH_REVIEW_REQUIRED", "NO_NAME_MATCH", "POSSIBLE_MATCH_REVIEW_REQUIRED"]);
    assert.equal(receipt.results[0].possibleMatches[0], "Alex Smith");
    assert.throws(() => screenExpertSnapshot(xml.replace("<Record_Count>2", "<Record_Count>3"), "OFAC", url, ["Alice Othername"]), /RECORD_COUNT_MISMATCH/);
    assert.throws(() => screenExpertSnapshot(xml.replace("</sdnList>", ""), "OFAC", url, ["Alice Othername"]), /UNSUPPORTED_OFAC_FORMAT/);
    assert.throws(() => screenExpertSnapshot(xml, "OFAC", url, ["Single"]), /INVALID_NAMES/);
});

test("expert UN screening covers listed individuals, aliases and entities", async () => {
    const { screenExpertSnapshot, UNSC_XML_URL } = await import("../../supabase/functions/_shared/gpir-regulatory-sources.mjs");
    const xml = '<CONSOLIDATED_LIST dateGenerated="2026-12-20T00:00:00Z"><INDIVIDUALS>' +
      '<INDIVIDUAL><FIRST_NAME>José</FIRST_NAME><SECOND_NAME>Ruiz</SECOND_NAME><INDIVIDUAL_ALIAS><ALIAS_NAME>Example Lastname</ALIAS_NAME></INDIVIDUAL_ALIAS></INDIVIDUAL>' +
      '</INDIVIDUALS><ENTITIES><ENTITY><FIRST_NAME>Trading Entity</FIRST_NAME><ENTITY_ALIAS><ALIAS_NAME>Example Merchant</ALIAS_NAME></ENTITY_ALIAS></ENTITY></ENTITIES></CONSOLIDATED_LIST>';
    const receipt = screenExpertSnapshot(xml, "UNSC", UNSC_XML_URL, ["Jose Ruiz", "Other Lastname", "Other Merchant", "Alice Othername"]);
    assert.equal(receipt.recordCount, 2);
    assert.deepEqual(receipt.results.map(r => r.result), ["POSSIBLE_MATCH_REVIEW_REQUIRED", "POSSIBLE_MATCH_REVIEW_REQUIRED", "POSSIBLE_MATCH_REVIEW_REQUIRED", "NO_NAME_MATCH"]);
    assert.equal(receipt.historicalProof, false);
});
