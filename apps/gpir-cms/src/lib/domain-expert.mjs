export const expertPrefix = 'gpir-expert:'

const nonempty = value => typeof value === 'string' && Boolean(value.trim())
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
function url(value) {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password ? parsed : null
  } catch { return null }
}
const source = value => Boolean(url(value?.url) && nonempty(value?.publisher) && date(value?.checkedAt))
const claim = value => nonempty(value?.text) && source(value?.source)
const claims = value => Array.isArray(value) && value.every(claim)
const tags = value => Array.isArray(value) && value.length > 0 && value.every(nonempty)
const exactKeys = (value, keys) => value && Object.keys(value).every(key => keys.includes(key))
const publicClaim = value => claim(value) && exactKeys(value, ['text', 'source', 'period'])
  && exactKeys(value.source, ['url', 'publisher', 'checkedAt'])

// Private review-only exact-date periods. End dates are exclusive and must be
// documented; no invented dates, overlap, future time or automatic approval.
// Completed years use a disclosed 365.25-day convention for combined intervals.
export function calculateExpertTenure(periods, asOf) {
  if (!date(asOf) || !Array.isArray(periods) || !periods.length || periods.length > 100)
    throw Error('Exact dated tenure evidence is required.')
  const intervals = periods.map(period => {
    if (!exactKeys(period, ['start', 'endExclusive', 'source']) ||
        !date(period.start) || !date(period.endExclusive) || period.start >= period.endExclusive ||
        period.endExclusive > asOf || !source(period.source) ||
        !exactKeys(period.source, ['url', 'publisher', 'checkedAt']) || period.source.checkedAt > asOf)
      throw Error('Invalid dated tenure period.')
    return [Date.parse(period.start), Date.parse(period.endExclusive)]
  }).sort((a,b)=>a[0]-b[0] || a[1]-b[1])
  const merged = []
  for (const interval of intervals) {
    const last = merged.at(-1)
    if (last && interval[0] <= last[1]) last[1] = Math.max(last[1], interval[1])
    else merged.push(interval.slice())
  }
  const days = merged.reduce((total, [start,end]) => total + (end-start)/86400000, 0)
  return { days, completedYears: Math.floor(days/365.25), asOf }
}

export function expertError(key, value, role, now = new Date()) {
  if (!/^gpir-expert:[0-9a-f]{32}$/.test(key) || value?.kind !== 'gpir-domain-expert' ||
      value.id !== key || !nonempty(value.name) || !url(value.officialBio?.url)) return 'Invalid expert identity or official source.'
  if (value.state === 'REVIEW' || value.state === 'ARCHIVED') return null
  if (value.state !== 'PUBLIC' || role !== 'admin') return 'An owner-authorized admin must release the profile.'
  const review = value.review
  const today = now.toISOString().slice(0, 10)
  const nextYear = new Date(now.getTime() + 366 * 86400000).toISOString().slice(0, 10)
  if (!['identity', 'tenure', 'contribution', 'independentEvidence', 'publicationClearance', 'ownerApproved']
      .every(check => review?.[check] === true) || !date(review.releaseThrough) ||
      review.releaseThrough < today || review.releaseThrough > nextYear ||
      !nonempty(review.ownerApprovalReference) || !nonempty(review.sanctionsScreeningScope)) {
    return 'Complete the evidence, clearance and owner approval checks before release.'
  }
  const summaryWords = typeof value.summary?.text === 'string' ? value.summary.text.trim().split(/\s+/).length : 0
  if (!/^[a-z][a-z0-9 -]+$/.test(value.sortKey ?? '') || ![value.title, value.employer, value.jurisdiction].every(nonempty)
      || ![value.regions, value.industries, value.topics].every(tags) || value.topics.length < 4 || value.topics.length > 6
      || !date(value.checkedAt) || value.checkedAt > today || !source(value.officialBio)
      || !exactKeys(value.officialBio, ['url', 'publisher', 'checkedAt'])
      || !publicClaim(value.summary) || summaryWords < 45 || summaryWords > 70
      || !Number.isInteger(value.verifiedYears) || value.verifiedYears < 16 || !publicClaim(value.tenureEvidence)
      || !claims(value.career) || value.career.length < 2 || value.career.length > 5
      || !value.career.every(item => publicClaim(item) && nonempty(item.period))
      || ![value.qualifications, value.recognition, value.corrections].every(items => claims(items) && items.every(publicClaim))
      || !publicClaim(value.contribution) ||
      value.contribution.source.publisher.trim().toLowerCase() === value.officialBio.publisher.trim().toLowerCase() ||
      url(value.contribution.source.url).hostname === url(value.officialBio.url).hostname) {
    return 'Complete dated, sourced career and profile evidence before release.'
  }
  // Existing accepted editorial profiles retain their current release rule; new
  // structured tenure evidence, when supplied, must reconcile before release.
  if (value.tenurePeriods != null) {
    try {
      if (calculateExpertTenure(value.tenurePeriods, value.checkedAt).completedYears !== value.verifiedYears)
        return 'Verified years must match non-overlapping dated tenure evidence.'
    } catch { return 'Resolve invalid dated tenure evidence before release.' }
  }
  if (value.nationality != null && (!exactKeys(value.nationality, ['code', 'label', 'source']) ||
      !/^[A-Z]{2}$/.test(value.nationality.code || '') || !nonempty(value.nationality.label) ||
      !source(value.nationality.source) || value.nationality.source.checkedAt > today ||
      !exactKeys(value.nationality.source, ['url', 'publisher', 'checkedAt']))) {
    return 'Nationality requires explicit public evidence; never infer it from jurisdiction.'
  }
  if ((value.linkedin && (!/^(www\.)?linkedin\.com$/.test(url(value.linkedin.url)?.hostname || '') ||
      !url(value.linkedin.url).pathname.startsWith('/in/') || value.linkedin.identityConfirmed !== true ||
      !exactKeys(value.linkedin, ['url', 'identityConfirmed']))) ||
      (value.portrait && (!url(value.portrait.url) || !nonempty(value.portrait.reuseLicense) ||
      value.portrait.identityConfirmed !== true || !exactKeys(value.portrait, ['url', 'reuseLicense', 'identityConfirmed'])))) {
    return 'Confirm identity and image reuse terms before adding optional media.'
  }
  return null
}
