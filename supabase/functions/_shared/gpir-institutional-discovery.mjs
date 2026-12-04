// One bounded correction to EXISTING approved institutional source indexes.
// This only chooses a discovery surface. It never changes registry trust,
// source identity, review status or publication eligibility.
const INSTITUTIONAL_INDEXES=Object.freeze({
  'CB-APAC-010':{
    profile:'rbi-rss-profile',
    url:'https://rbi.org.in/pressreleases_rss.xml',
    host:'rbi.org.in',
    jurisdiction:'IN'
  },
  'CB-APAC-002':{
    profile:'mas-rss',
    url:'https://www.mas.gov.sg/news?content_type=Media%20Releases&page=1',
    host:'www.mas.gov.sg',
    jurisdiction:'SG'
  },
  'CB-EUR-001':{
    profile:'ecb-rss',
    url:'https://www.ecb.europa.eu/rss/press.html',
    host:'www.ecb.europa.eu',
    jurisdiction:'EU'
  }
});

export function governedInstitutionalDiscovery(source) {
  const match=INSTITUTIONAL_INDEXES[source?.source_id];
  if(!match || source?.source_status!=='GREEN' || source?.parser_profile!==match.profile)
    return null;
  let official,declared;
  try {
    official=new URL(source.official_url);
    declared=new URL(source.feed_or_index_url || source.official_url);
  } catch { return null; }
  // Never redirect an unverified registry to a new trust origin.
  const approvedHost=(url)=>url.protocol==='https:' && !url.username &&
    !url.password && (url.hostname===match.host ||
      (match.host==='rbi.org.in' && url.hostname==='www.rbi.org.in') ||
      (match.host==='www.mas.gov.sg' && url.hostname==='mas.gov.sg'));
  if(!approvedHost(official)||!approvedHost(declared)) return null;
  return {url:match.url,jurisdiction:match.jurisdiction,
    sourceId:source.source_id,parserProfile:source.parser_profile};
}

export function institutionalDocumentProvenance({
  sourceId,sourceUrl,indexUrl,publishedAt,contentHash,rawEvidence
}) {
  const expected=INSTITUTIONAL_INDEXES[sourceId];
  if(!expected || typeof sourceUrl!=='string' ||
     typeof contentHash!=='string' || !/^[a-f0-9]{64}$/i.test(contentHash))
    return null;
  let document,index;
  try {document=new URL(sourceUrl);index=new URL(indexUrl)}catch{return null}
  const official=(url)=>url.protocol==='https:'&&!url.username&&!url.password &&
    (url.hostname===expected.host ||
      (expected.host==='rbi.org.in'&&url.hostname==='www.rbi.org.in') ||
      (expected.host==='www.mas.gov.sg'&&url.hostname==='mas.gov.sg'));
  if(!official(document)||!official(index) ||
     typeof rawEvidence!=='string' || rawEvidence.trim().length<60)
    return null;
  const date=publishedAt?new Date(publishedAt):null;
  return {
    institution_source_id:sourceId,
    jurisdiction:expected.jurisdiction,
    source_document_url:document.href,
    discovery_index_url:index.href,
    source_publication_date:date&&!Number.isNaN(date.getTime())?date.toISOString():null,
    acquisition_evidence_sha256:contentHash.toLowerCase(),
    flow_classification:'REQUIRES_DOCUMENT_LEVEL_REVIEW',
    claim_verification_status:'NOT_CLAIM_VALIDATED',
    publication_eligible:false,
    editorial_reference_only:true
  };
}
