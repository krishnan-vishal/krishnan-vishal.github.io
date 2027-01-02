import { contextualAskQuery, retrieveGovernedEvidence, retrievePolicyRateEvidence, summarizeGovernedAsk }
  from './gpir-governed-ask.mjs';
const API_PATH = '/functions/v1/gpir-reader-summary';
const DISCLAIMER = 'GPIR FX Intelligence is for research and information only. Reference rates are indicative, not transaction quotes. Historical performance does not predict future movements. Not financial advice.';
const PERIODS = Object.freeze([
  Object.freeze({ id: 'W', label: 'Weekly', months: null, days: 7 }),
  Object.freeze({ id: 'M', label: 'Monthly', months: 1 }),
  Object.freeze({ id: 'Q', label: 'Quarterly', months: 3 }),
  Object.freeze({ id: 'Y', label: 'Yearly', months: 12 }),
  Object.freeze({ id: '5Y', label: 'Five Years', months: 60 }),
  Object.freeze({ id: 'MAX', label: 'Maximum Available History', months: null })
]);
const CACHE_TTL_MS = 60 * 1000;
const AUTO_REFRESH_MS = 30 * 60 * 1000;
const FX_EDITORIAL_URL = '/assets/data/fx/editorial-public.json';
const FX_POLICY_COUNTRIES = Object.freeze({ AUD: 'AU', BRL: 'BR', JPY: 'JP', USD: 'US' });
let editorialIndexRequest = null;
let countryContextRequest = null;
async function loadPublishedFxEditorial() {
  if (!editorialIndexRequest) editorialIndexRequest = fetch(FX_EDITORIAL_URL, {cache:'no-store'})
    .then(response => response.ok ? response.json() : null)
    .then(data => data?.source === 'contentful-published-public' && Array.isArray(data.records)
      ? data.records : [])
    .catch(() => []);
  return editorialIndexRequest;
}
export function publishedPairEditorial(records, pair) {
  const code = pair?.base + '/' + pair?.quote;
  return Array.isArray(records) ? records.filter(item =>
    item?.pair === code && typeof item.title === 'string' &&
    typeof item.summary === 'string' && typeof item.url === 'string' && item.url.startsWith('/') && !item.url.startsWith('//') && !item.url.includes('..'))
    .slice(0, 3) : [];
}

export function countryEvidenceForPair(registry, paymentEvidence, pair) {
  const currencies = new Set([pair.base, pair.quote]);
  const evidence = [];
  const urls = new Set();
  for (const row of registry?.countries || []) {
    if (!currencies.has(row.currencyCode) || !Array.isArray(paymentEvidence?.[row.countryCode])) continue;
    for (const item of paymentEvidence[row.countryCode]) {
      if (!/^https:\/\/[^\s]+$/.test(item.url || '') || !item.title || urls.has(item.url)) continue;
      urls.add(item.url);
      evidence.push({ title: item.title, url: item.url, country: row.country,
        publishedDate: item.publishedDate, retrievedDate: item.retrievedDate });
    }
  }
  return evidence.sort((left, right) => (right.publishedDate || '').localeCompare(left.publishedDate || '')).slice(0, 4);
}

async function loadFxCountryEvidence(pair) {
  const read = async path => {
    const response = await fetch(path);
    if (!response.ok) throw Error('FX_COUNTRY_EVIDENCE_UNAVAILABLE');
    return response.json();
  };
  if (!countryContextRequest) countryContextRequest = Promise.all([
    read('/assets/data/fx/country-currency-registry.json'), read('/assets/data/country-intelligence.json')
  ]).catch(error => { countryContextRequest = null; throw error; });
  const [registry, data] = await countryContextRequest;
  return countryEvidenceForPair(registry, data.paymentEvidence, pair);
}
const RESPONSE_CACHE_MAX_ENTRIES = 24;
const responseCache = new Map();
const pendingRequests = new Map();
let responseCacheGeneration = 0;

export function normalizeFxPair(base, quote) {
  const first = typeof base === 'string' ? base.trim().toUpperCase() : '';
  const second = typeof quote === 'string' ? quote.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(first) && /^[A-Z]{3}$/.test(second) && first !== second
    ? Object.freeze({ base: first, quote: second }) : null;
}

export function selectionFromSearch(search) {
  const params = new URLSearchParams(search || '');
  const pair = normalizeFxPair(params.get('base'), params.get('quote'));
  if (!pair) return null;
  const requestedPeriod = params.get('period');
  const period = PERIODS.some(item => item.id === requestedPeriod) ? requestedPeriod : 'M';
  return Object.freeze({ ...pair, period });
}

export function fxIntelligenceReturnTo(pair, period = 'M') {
  if (!normalizeFxPair(pair?.base, pair?.quote)) return '/pages/fx/intelligence.html';
  const selectedPeriod = PERIODS.some(item => item.id === period) ? period : 'M';
  const params = new URLSearchParams({
    base: pair.base.toUpperCase(),
    quote: pair.quote.toUpperCase(),
    period: selectedPeriod
  });
  return `/pages/fx/intelligence.html?${params}`;
}

function sortedPoints(points) {
  if (!Array.isArray(points)) return [];
  return points.filter(point => /^\d{4}-\d{2}-\d{2}$/.test(point?.date || '') &&
    Number.isFinite(point.rate) && point.rate > 0)
    .map(point => Object.freeze({ date: point.date, rate: point.rate }))
    .sort((left, right) => left.date.localeCompare(right.date));
}

function subtractPeriod(date, period) {
  const result = new Date(`${date}T00:00:00.000Z`);
  if (period.days) result.setUTCDate(result.getUTCDate() - period.days);
  else {
    const day = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() - period.months);
    const lastDay = new Date(Date.UTC(result.getUTCFullYear(),
      result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCDate(Math.min(day, lastDay));
  }
  return result.toISOString().slice(0, 10);
}

export function pointsForPeriod(points, periodId, anchorDate = points.at(-1)?.date) {
  const period = PERIODS.find(item => item.id === periodId);
  const ordered = sortedPoints(points);
  if (!period || !anchorDate || !ordered.length) return [];
  if (period.id === 'MAX') return ordered;
  const start = subtractPeriod(anchorDate, period);
  return ordered.filter(point => point.date >= start && point.date <= anchorDate);
}

function sampleVolatility(returns) {
  if (returns.length < 20) return null;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    (returns.length - 1);
  return Math.sqrt(variance * 252) * 100;
}

export function calculateMetrics(input) {
  const points = sortedPoints(input);
  if (points.length < 2) return Object.freeze({ status: 'INSUFFICIENT_OBSERVATIONS',
    observations: points.length });
  const first = points[0];
  const latest = points[points.length - 1];
  const rates = points.map(point => point.rate);
  const returns = rates.slice(1).map((rate, index) => Math.log(rate / rates[index]));
  const high = points.reduce((best, point) => point.rate > best.rate ? point : best);
  const low = points.reduce((best, point) => point.rate < best.rate ? point : best);
  const percentile = rates.filter(rate => rate <= latest.rate).length / rates.length * 100;
  const positive = returns.filter(value => value > 0).length;
  const negative = returns.filter(value => value < 0).length;
  const flat = returns.length - positive - negative;

  return Object.freeze({
    status: 'AVAILABLE',
    observations: points.length,
    first, latest, high, low,
    change: latest.rate - first.rate,
    changePercent: (latest.rate / first.rate - 1) * 100,
    returns: Object.freeze(returns),
    annualizedVolatility: sampleVolatility(returns),
    movingAverages: Object.freeze(Object.fromEntries([20, 50, 200].map(windowSize => [
      windowSize, points.length >= windowSize
        ? rates.slice(-windowSize).reduce((sum, rate) => sum + rate, 0) / windowSize : null
    ]))),
    historicalPercentile: percentile,
    distribution: Object.freeze({ positive, negative, flat, observations: returns.length })
  });
}

export function previousPeriodPoints(points, periodId, anchorDate = points.at(-1)?.date) {
  const period = PERIODS.find(item => item.id === periodId);
  if (!period || period.id === 'MAX' || !anchorDate) return [];
  const currentStart = subtractPeriod(anchorDate, period);
  const previousEnd = new Date(`${currentStart}T00:00:00.000Z`);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
  const previousAnchor = previousEnd.toISOString().slice(0, 10);
  const previousStart = subtractPeriod(previousAnchor, period);
  return sortedPoints(points).filter(point =>
    point.date >= previousStart && point.date <= previousAnchor);
}

function chartSample(points, maxBuckets = 120) {
  if (points.length <= maxBuckets * 4) return points;
  const bucketSize = Math.ceil(points.length / maxBuckets);
  const selected = new Set([0, points.length - 1]);
  for (let start = 0; start < points.length; start += bucketSize) {
    const end = Math.min(points.length, start + bucketSize);
    let lowIndex = start;
    let highIndex = start;
    for (let index = start + 1; index < end; index++) {
      if (points[index].rate < points[lowIndex].rate) lowIndex = index;
      if (points[index].rate > points[highIndex].rate) highIndex = index;
    }
    selected.add(start);
    selected.add(end - 1);
    selected.add(lowIndex);
    selected.add(highIndex);
  }
  return [...selected].sort((left, right) => left - right).map(index => points[index]);
}

export function comparableRateObservation(points, currentRate, tolerancePercent = 1) {
  if (!Number.isFinite(currentRate) || currentRate <= 0) return null;
  const ordered = sortedPoints(points);
  for (let index = ordered.length - 2; index >= 0; index--) {
    const point = ordered[index];
    if (Math.abs(point.rate / currentRate - 1) * 100 <= tolerancePercent) return point;
  }
  return null;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function number(value, digits = 2) {
  return Number.isFinite(value) ? value.toLocaleString('en-US', {
    minimumFractionDigits: digits, maximumFractionDigits: digits
  }) : 'Unavailable';
}

function percent(value) {
  if (!Number.isFinite(value)) return 'Unavailable';
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}%`;
}

function ordinal(value) {
  if (!Number.isFinite(value)) return 'Unavailable';
  const rounded = Math.round(value);
  const tens = rounded % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[rounded % 10] || 'th');
  return `${rounded}${suffix}`;
}

function rateDigits(pair) {
  return pair.quote === 'JPY' ? 3 : 5;
}

function rateText(value, pair) {
  return Number.isFinite(value) ? number(value, rateDigits(pair)) : 'Unavailable';
}

export function answerFxQuestion(question, metrics, previousMetrics, pair, periodLabel) {
  const scope = pair.base + '/' + pair.quote + ' over the ' + periodLabel.toLowerCase() + ' period';
  if (metrics?.status !== 'AVAILABLE') return Object.freeze({
    status: 'INSUFFICIENT_DATA',
    answer: 'Insufficient verified observations are available to answer this question for ' + scope + '.'
  });
  const movement = pair.base + ' ' + (metrics.changePercent > 0 ? 'strengthened' :
    metrics.changePercent < 0 ? 'weakened' : 'was unchanged') + ' against ' + pair.quote +
    ' by ' + percent(metrics.changePercent) + ' across ' + metrics.observations +
    ' source observations from ' + metrics.first.date + ' to ' + metrics.latest.date + '.';
  const term = String(question || '').toLowerCase();
  let answer;
  if (/volatil|risk|variation/.test(term)) {
    answer = metrics.annualizedVolatility == null
      ? movement + ' Annualised realised volatility is unavailable because at least 20 daily returns are required.'
      : movement + ' Annualised realised volatility was ' + number(metrics.annualizedVolatility, 2) + '%.';
  } else if (/high|low|range|maximum|minimum/.test(term)) {
    answer = 'For ' + scope + ', the verified low was ' + rateText(metrics.low.rate, pair) +
      ' on ' + metrics.low.date + ' and the verified high was ' + rateText(metrics.high.rate, pair) +
      ' on ' + metrics.high.date + '. ' + movement;
  } else if (/previous|compare|comparison/.test(term)) {
    answer = movement + ' ' + previousLabel(metrics, previousMetrics);
  } else {
    answer = movement + ' The observed range was ' + rateText(metrics.low.rate, pair) + ' to ' +
      rateText(metrics.high.rate, pair) + '.';
  }
  if (/why|cause|reason|forecast|next/.test(term))
    answer += ' These verified calculations do not establish a cause or support a forecast.';
  return Object.freeze({ status: 'AVAILABLE', answer });
}

export function referenceConversion(amount, rate) {
  return Number.isFinite(amount) && amount >= 0 && Number.isFinite(rate) && rate > 0
    ? amount * rate : null;
}

function sourceCurrencyOptions(currencies, selected) {
  const entries = Object.entries(currencies || {})
    .map(([code, currency]) => [code,
      typeof currency === 'string' ? currency : currency?.name])
    .filter(([code, name]) => /^[A-Z]{3}$/.test(code) && typeof name === 'string')
    .sort(([left], [right]) => left.localeCompare(right));
  if (!entries.length) return `<option value="${escapeHtml(selected)}">${escapeHtml(selected)}</option>`;
  return entries.map(([code, name]) => `<option value="${escapeHtml(code)}"${code === selected ? ' selected' : ''}>${escapeHtml(code)} · ${escapeHtml(name)}</option>`).join('');
}

function chartSvg(points, previousMetrics, pair, allPoints) {
  if (points.length < 2) return '<p class="fxi-unavailable">A trend chart requires at least two source observations in this period.</p>';
  const width = 900;
  const height = 220;
  const margin = { top: 14, right: 24, bottom: 28, left: 80 };
  const indexByDate = new Map(allPoints.map((point, index) => [point.date, index]));
  const averages = [20, 50, 200].map(windowSize => {
    const values = [];
    points.forEach((point, index) => {
      const sourceIndex = indexByDate.get(point.date);
      if (sourceIndex < windowSize - 1) return;
      const window = allPoints.slice(sourceIndex - windowSize + 1, sourceIndex + 1);
      if (window.length === windowSize)
        values.push({ date: point.date,
          rate: window.reduce((sum, item) => sum + item.rate, 0) / windowSize });
    });
    return { windowSize, values };
  });
  const previous = previousMetrics?.status === 'AVAILABLE' ? previousMetrics.latest.rate : null;
  const plottedValues = [...points.map(point => point.rate),
    ...averages.flatMap(series => series.values.map(item => item.rate)),
    ...(Number.isFinite(previous) ? [previous] : [])];
  const min = Math.min(...plottedValues);
  const max = Math.max(...plottedValues);
  const span = max - min || max * 0.02;
  const x = index => margin.left + index / (points.length - 1) * (width - margin.left - margin.right);
  const y = value => margin.top + (max + span * 0.08 - value) /
    (span * 1.16) * (height - margin.top - margin.bottom);
  const path = points.map((point, index) =>
    `${index ? 'L' : 'M'}${x(index).toFixed(2)},${y(point.rate).toFixed(2)}`).join(' ');
  const dots = points.map((point, index) =>
    `<circle cx="${x(index).toFixed(2)}" cy="${y(point.rate).toFixed(2)}" r="2.1"><title>${escapeHtml(point.date)} · ${escapeHtml(rateText(point.rate, pair))}</title></circle>`).join('');
  const visibleIndexByDate = new Map(points.map((point, index) => [point.date, index]));
  const averageLines = averages.map(series => series.values.length > 1
    ? `<polyline class="fxi-average-line fxi-average-${series.windowSize}" points="${series.values.map(item => `${x(visibleIndexByDate.get(item.date)).toFixed(2)},${y(item.rate).toFixed(2)}`).join(' ')}"><title>${series.windowSize}-observation moving average using observed fixings</title></polyline>`
    : '').join('');
  const previousLine = Number.isFinite(previous)
    ? `<line class="fxi-previous-line" x1="${margin.left}" x2="${width - margin.right}" y1="${y(previous).toFixed(2)}" y2="${y(previous).toFixed(2)}"><title>Previous-period close ${escapeHtml(rateText(previous, pair))}</title></line>` : '';
  return `<svg class="fxi-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(pair.base)}/${escapeHtml(pair.quote)} observed reference rates over time">
    <line class="fxi-axis" x1="${margin.left}" x2="${width - margin.right}" y1="${height - margin.bottom}" y2="${height - margin.bottom}"></line>
    <line class="fxi-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y(min).toFixed(2)}" y2="${y(min).toFixed(2)}"></line>
    <line class="fxi-grid" x1="${margin.left}" x2="${width - margin.right}" y1="${y(max).toFixed(2)}" y2="${y(max).toFixed(2)}"></line>
    <text class="fxi-axis-label" x="8" y="${y(max).toFixed(2)}">${escapeHtml(rateText(max, pair))}</text>
    <text class="fxi-axis-label" x="8" y="${y(min).toFixed(2)}">${escapeHtml(rateText(min, pair))}</text>
    ${averageLines}${previousLine}<path class="fxi-rate-line" d="${path}"></path><g class="fxi-rate-dots">${dots}</g>
    <text class="fxi-date-label" x="${margin.left}" y="${height - 8}">${escapeHtml(points[0].date)}</text>
    <text class="fxi-date-label" x="${width - margin.right}" y="${height - 8}" text-anchor="end">${escapeHtml(points.at(-1).date)}</text>
  </svg>`;
}

function periodMetrics(points, period, anchorDate) {
  return calculateMetrics(pointsForPeriod(points, period.id, anchorDate));
}

function formatMetric(value, pair) {
  return value?.status === 'AVAILABLE' ? percent(value.changePercent) : 'Unavailable';
}

function rangeLadder(points, anchorDate, pair) {
  const allMetrics = calculateMetrics(points);
  const fullLow = allMetrics.status === 'AVAILABLE' ? allMetrics.low.rate : 0;
  const fullHigh = allMetrics.status === 'AVAILABLE' ? allMetrics.high.rate : 0;
  const span = fullHigh - fullLow;
  const position = rate => span > 0
    ? Math.max(0, Math.min(100, (rate - fullLow) / span * 100)) : 50;
  return PERIODS.map((period, index) => {
    const metrics = periodMetrics(points, period, anchorDate);
    const label = period.id === 'MAX' ? 'Maximum available' : period.label;
    const low = metrics.status === 'AVAILABLE' ? position(metrics.low.rate) : 0;
    const high = metrics.status === 'AVAILABLE' ? position(metrics.high.rate) : 0;
    const marker = metrics.status === 'AVAILABLE' ? position(metrics.latest.rate) : 0;
    const width = Math.max(high - low, metrics.status === 'AVAILABLE' ? 1 : 0);
    return `<article class="fxi-range-row"${metrics.status === 'AVAILABLE' ? ` style="--range-start:${low}%;--range-width:${width}%;--range-marker:${marker}%"` : ''}>
      <strong><span class="fxi-range-index">${String(index + 1).padStart(2, '0')}</span>${escapeHtml(label)}</strong>
      <div class="fxi-range-track" role="img" aria-label="${escapeHtml(label)} low to high range${metrics.status === 'AVAILABLE' ? `, latest fixing ${rateText(metrics.latest.rate, pair)}` : ', unavailable'}"><span></span><i></i></div>
      <span class="fxi-range-values">${metrics.status === 'AVAILABLE' ? `${escapeHtml(rateText(metrics.low.rate, pair))} – ${escapeHtml(rateText(metrics.high.rate, pair))}` : 'Unavailable'}</span>
      <small>${metrics.status === 'AVAILABLE' ? `${escapeHtml(metrics.low.date)} → ${escapeHtml(metrics.high.date)} · ${metrics.observations} fixings` : 'Insufficient observations'}</small>
    </article>`;
  }).join('');
}

function movementHeatmap(points, pair) {
  const recent = points.slice(-252);
  if (recent.length < 2) return '<p class="fxi-unavailable">Daily movement distribution is unavailable until at least two fixings exist.</p>';
  const cells = recent.map((point, index) => {
    if (index === 0) return `<span class="fxi-heat fxi-flat" title="${escapeHtml(point.date)} · reference fixing">•</span>`;
    const delta = point.rate - recent[index - 1].rate;
    const state = delta > 0 ? 'fxi-up' : delta < 0 ? 'fxi-down' : 'fxi-flat';
    const symbol = delta > 0 ? '↑' : delta < 0 ? '↓' : '•';
    return `<span class="fxi-heat ${state}" title="${escapeHtml(point.date)} · ${symbol} ${escapeHtml(percent((point.rate / recent[index - 1].rate - 1) * 100))}">${symbol}</span>`;
  }).join('');
  return `<div class="fxi-heatmap" role="img" aria-label="${recent.length} observed daily movements from ${escapeHtml(recent[0].date)} to ${escapeHtml(recent.at(-1).date)}; blue arrows indicate base strengthening, orange arrows indicate base weakening">${cells}</div>
    <div class="fxi-heatmap-legend"><span>Each square = one observed fixing</span><span><i class="fxi-up">↑</i> ${escapeHtml(pair.base)} strengthened</span><span><i class="fxi-down">↓</i> ${escapeHtml(pair.base)} weakened</span><span>Weekends / missing dates omitted</span></div>`;
}

function previousLabel(current, previous) {
  if (current.status !== 'AVAILABLE' || previous.status !== 'AVAILABLE')
    return 'Previous-period comparison unavailable: insufficient source observations.';
  const delta = current.changePercent - previous.changePercent;
  return `Current ${percent(current.changePercent)} vs previous ${percent(previous.changePercent)} (${percent(delta)} percentage-point difference).`;
}

export function buildCardMarkup(history, capture, captureStatus, selectedPeriod, amount, editorialRecords = []) {
  const pair = normalizeFxPair(...history.pair.split('/'));
  const allPoints = sortedPoints(history.points);
  const anchor = history.lastFixingDate;
  const selectedPoints = pointsForPeriod(allPoints, selectedPeriod, anchor);
  const plottedPoints = chartSample(selectedPoints);
  const metrics = calculateMetrics(selectedPoints);
  const previousPoints = previousPeriodPoints(allPoints, selectedPeriod, anchor);
  const previousMetrics = calculateMetrics(previousPoints);
  const allFiveYears = pointsForPeriod(allPoints, '5Y', anchor);
  const fiveYearMetrics = calculateMetrics(allFiveYears);
  const latest = allPoints.at(-1);
  const currentRate = latest?.rate;
  const closeObservation = comparableRateObservation(allPoints, currentRate);
  const conversion = referenceConversion(amount, currentRate);
  const trend = metrics.status === 'AVAILABLE'
    ? metrics.changePercent > 0 ? '↑ Appreciated' : metrics.changePercent < 0 ? '↓ Depreciated' : '• Unchanged'
    : 'Trend unavailable';
  const movementBrief = metrics.status === 'AVAILABLE'
    ? `${pair.base} ${metrics.changePercent > 0 ? 'strengthened' : metrics.changePercent < 0 ? 'weakened' : 'was unchanged'} against ${pair.quote} by ${percent(metrics.changePercent)} over the selected observations. ${metrics.annualizedVolatility == null ? 'Annualised volatility is unavailable with fewer than 20 daily returns.' : `Annualised realised volatility: ${number(metrics.annualizedVolatility, 2)}%.`}`
    : 'Movement and volatility are unavailable because this period does not contain enough observations.';
  const crossBorderBrief = metrics.status === 'AVAILABLE' && Number.isFinite(amount)
    ? `A ${number(amount, 0)} ${pair.base} reference conversion changed by ${number(amount * metrics.change, 2)} ${pair.quote} between the first and latest selected fixings. This is a computed reference comparison, not a remittance quote.`
    : 'Computed cross-border conversion comparison unavailable: insufficient observations or invalid amount.';
  const historyBrief = metrics.status === 'AVAILABLE'
    ? `The selected period contains ${metrics.observations} observed fixings. The latest fixing is at the ${ordinal(metrics.historicalPercentile)} percentile of this period's observed rates. This describes history only; it is not a forecast.`
    : 'Historical interpretation unavailable: insufficient source observations.';
  const archiveText = captureStatus === 'AVAILABLE' && capture
    ? `GPIR archive capture ${rateText(capture.rate, pair)} · ${capture.capturedAt} · ${capture.source}. Historical statistics use the displayed observation series.`
    : 'No validated GPIR capture is currently available for this pair.';
  const peerHtml = history.peerStatus === 'AVAILABLE' && history.peerComparisons.length
    ? `<div class="fxi-peer-grid">${history.peerComparisons.map(peer => `<div><strong>${escapeHtml(peer.pair)}</strong><span>${escapeHtml(rateText(peer.rate, normalizeFxPair(...peer.pair.split('/'))))}</span><small>Computed from same-date common EUR reference fixings · ${escapeHtml(peer.date)}</small></div>`).join('')}</div>`
    : '<p class="fxi-unavailable">Same-date validated peer observations are unavailable.</p>';
  const comparableText = closeObservation
    ? `${closeObservation.date} · ${rateText(closeObservation.rate, pair)} (within 1% of latest)`
    : 'No earlier fixing is within 1% of the latest rate.';
  const periodCodes = { W: '1W', M: '1M', Q: '3M', Y: '1Y', '5Y': '5Y', MAX: 'MAX' };
  const periodButtons = PERIODS.map(period => `<button type="button" class="fxi-period${period.id === selectedPeriod ? ' is-selected' : ''}" data-period="${period.id}" aria-label="Show ${escapeHtml(period.label.toLowerCase())} history" aria-pressed="${period.id === selectedPeriod}"><strong>${periodCodes[period.id]}</strong><span>${escapeHtml(period.label)}</span></button>`).join('');
  const activeChange = metrics.status === 'AVAILABLE' ? percent(metrics.changePercent) : 'Unavailable';
  const currentVolatility = metrics.annualizedVolatility == null
    ? 'Unavailable' : `${number(metrics.annualizedVolatility, 2)}%`;
  const lastComparable = fiveYearMetrics.status === 'AVAILABLE'
    ? percent(fiveYearMetrics.changePercent) : 'Unavailable';
  const distribution = metrics.status === 'AVAILABLE'
    ? `${metrics.distribution.positive} up · ${metrics.distribution.negative} down · ${metrics.distribution.flat} flat`
    : 'Unavailable';
  const availableYears = allPoints.length > 1
    ? `${allPoints[0].date} – ${allPoints.at(-1).date}` : 'Unavailable';
  const supplementarySource = history.sourceKind === 'SUPPLEMENTARY_REFERENCE';
  const sourceRateLabel = supplementarySource
    ? 'Supplementary daily reference rate'
    : history.rateMethod === 'ECB_EUR_PIVOT_CROSS_RATE'
      ? 'ECB euro-pivot cross-rate via Frankfurter'
      : 'ECB euro reference rate via Frankfurter';
  const recentPoints = allPoints.slice(-252);
  const yearMetrics = calculateMetrics(recentPoints);
  const rangePosition = yearMetrics.status === 'AVAILABLE' &&
    yearMetrics.high.rate !== yearMetrics.low.rate
    ? Math.max(0, Math.min(100, (currentRate - yearMetrics.low.rate) /
      (yearMetrics.high.rate - yearMetrics.low.rate) * 100)) : 50;
  const gaugeAngle = rangePosition * 1.3 - 65;
  const latestMoveMetrics = calculateMetrics(allPoints.slice(-2));
  const monthMetrics = calculateMetrics(pointsForPeriod(allPoints, 'M', anchor));
  const periodLabel = PERIODS.find(item => item.id === selectedPeriod)?.label || 'Monthly';
  const observationWindow = selectedPoints.length > 1
    ? `${selectedPoints.length} observed fixings · ${selectedPoints[0].date} – ${selectedPoints.at(-1).date}`
    : 'Insufficient observed fixings';
  const movementTakeaway = metrics.status === 'AVAILABLE'
    ? `The pair ${metrics.changePercent >= 0 ? 'rose' : 'fell'} ${percent(metrics.changePercent)} across ${metrics.observations} observed fixings.`
    : 'Movement summary unavailable for this period.';
  const approvedEditorial = publishedPairEditorial(editorialRecords, pair);
  const editorialTakeaway = approvedEditorial.length
    ? approvedEditorial[0].summary : 'No cited pair-specific research is attached to this period.';
  const crossBorderTakeaway = metrics.status === 'AVAILABLE'
    ? `A ${number(amount, 0)} ${pair.base} reference conversion differs by ${number(amount * metrics.change, 2)} ${pair.quote} across this period.`
    : 'No conversion comparison is available for this period.';
  const historicalTakeaway = metrics.status === 'AVAILABLE'
    ? `Latest fixing ranks at the ${ordinal(metrics.historicalPercentile)} percentile of this period.`
    : 'Historical interpretation is unavailable for this period.';
  const evidenceWindow = selectedPoints.length > 1
    ? `${selectedPoints[0].date} to ${selectedPoints.at(-1).date}` : 'Unavailable';
  const sourceLink = `<a href="${escapeHtml(history.sourceUrl)}" target="_blank" rel="noopener noreferrer">${supplementarySource ? 'Supplementary reference-rate source' : 'ECB reference-rate source'}</a>`;
  const coverageNotice = history.coverageStatus === 'LIMITED' && history.coverageNotice
    ? `<section class="fxi-coverage-limit" role="status"><strong>Limited historical coverage</strong><p>${escapeHtml(history.coverageNotice)}</p></section>` : '';
  const briefCards = [
    { number: '01', type: 'COMPUTED', title: 'Movement & volatility',
      body: movementBrief, takeaway: movementTakeaway,
      evidence: `${metrics.status === 'AVAILABLE' ? `${metrics.observations} fixings; high ${rateText(metrics.high.rate, pair)} on ${metrics.high.date}; low ${rateText(metrics.low.rate, pair)} on ${metrics.low.date}.` : 'Insufficient observations for computed evidence.'}`,
      source: `${sourceLink} · observed window ${escapeHtml(evidenceWindow)}.` },
    { number: '02', type: 'EDITORIAL / CITED', title: 'Economic & policy drivers',
      body: approvedEditorial.length ? approvedEditorial.map(item => item.title).join(' · ') : 'No validated, pair-specific editorial research is currently attached. No causal driver is inferred from rate movement.',
      takeaway: editorialTakeaway,
      evidence: approvedEditorial.length ? 'Published Contentful editorial references explicitly name this pair; verify publication dates against the selected historical period. No causal driver is inferred from rate movement alone.' : 'GPIR editorial evidence is unavailable for this pair and selected period; rate movement alone is not treated as evidence of a policy or economic cause.',
      source: approvedEditorial.length ? approvedEditorial.map(item => '<a href="' + escapeHtml(item.url) + '">' + escapeHtml(item.title) + '</a>').join(' · ') : 'Research source unavailable — no event, statement, forecast or causal claim has been added.' },
    { number: '03', type: 'COMPUTED', title: 'Cross-border implications',
      body: crossBorderBrief, takeaway: crossBorderTakeaway,
      evidence: `Reference-only comparison uses the first and latest observed fixings in ${escapeHtml(evidenceWindow)} and the entered amount; it excludes fees, spreads and provider quotes.`,
      source: `${sourceLink} · deterministic calculation from the displayed pair series.` },
    { number: '04', type: 'COMPUTED', title: 'Historical interpretation',
      body: `${historyBrief} Last earlier observation within 1% of the latest rate: ${comparableText}.`,
      takeaway: historicalTakeaway,
      evidence: `${metrics.status === 'AVAILABLE' ? `Percentile ranks the latest fixing against ${metrics.observations} observed rates in the selected period.` : 'Insufficient observations for a historical rank.'} Comparable-rate tolerance: 1%. ${escapeHtml(archiveText)}`,
      source: `${sourceLink} · historical description only, not a forecast.` }
  ];
  return `<header class="fxi-header">
    <div class="fxi-header-pair"><p class="fxi-eyebrow">GPIR · CURRENCY INTELLIGENCE</p><div class="fxi-pair-symbols" aria-hidden="true"><span>${escapeHtml(pair.base)}</span><span>${escapeHtml(pair.quote)}</span></div><h1>${escapeHtml(pair.base)} <i>/</i> ${escapeHtml(pair.quote)}</h1><p class="fxi-full-name">${escapeHtml(history.baseName)} → ${escapeHtml(history.quoteName)}</p>
      <div class="fxi-pair-controls"><label>Base<select data-base>${sourceCurrencyOptions(history.currencies, pair.base)}</select></label><span aria-hidden="true">/</span><label>Quote<select data-quote>${sourceCurrencyOptions(history.currencies, pair.quote)}</select></label></div>
    </div>
    <div class="fxi-header-rate"><p class="fxi-eyebrow">${escapeHtml(sourceRateLabel)} · 1 ${escapeHtml(pair.base)} =</p><strong>${escapeHtml(rateText(currentRate, pair))} <small>${escapeHtml(pair.quote)}</small></strong>
      <div class="fxi-rate-badges"><span class="${latestMoveMetrics.status === 'AVAILABLE' && latestMoveMetrics.changePercent >= 0 ? 'fxi-badge-up' : 'fxi-badge-down'}">${latestMoveMetrics.status === 'AVAILABLE' ? `${latestMoveMetrics.changePercent >= 0 ? '↑' : '↓'} ${percent(latestMoveMetrics.changePercent)} latest fixing` : 'Latest move unavailable'}</span><span class="${monthMetrics.status === 'AVAILABLE' && monthMetrics.changePercent >= 0 ? 'fxi-badge-up' : 'fxi-badge-down'}">${monthMetrics.status === 'AVAILABLE' ? `${monthMetrics.changePercent >= 0 ? '↑' : '↓'} ${percent(monthMetrics.changePercent)} 1M` : '1M unavailable'}</span></div>
      <p class="fxi-fixing"><span>✓ ${supplementarySource ? 'Validated supplementary reference observation' : 'Official reference fixing'}</span><br>Observation date ${escapeHtml(history.lastFixingDate)} · retrieved ${escapeHtml(history.retrievedAt)}</p>
    </div>
    <div class="fxi-header-range"><p class="fxi-eyebrow">52-WEEK OBSERVED RANGE</p><div class="fxi-range-gauge" style="--gauge-position:${rangePosition}%;--gauge-angle:${gaugeAngle}deg"><span></span><i></i></div><div class="fxi-gauge-labels"><span>Low ${escapeHtml(yearMetrics.status === 'AVAILABLE' ? rateText(yearMetrics.low.rate, pair) : 'Unavailable')}</span><span>High ${escapeHtml(yearMetrics.status === 'AVAILABLE' ? rateText(yearMetrics.high.rate, pair) : 'Unavailable')}</span></div><strong>${yearMetrics.status === 'AVAILABLE' ? `${number(rangePosition, 0)}%` : 'Unavailable'}</strong><small>of observed 52-week range</small></div>
  </header>
  ${coverageNotice}
  <section class="fxi-section fxi-ask" aria-label="ASK GPIR for this FX pair"><div class="fxi-section-heading"><div><p class="fxi-kicker">PAIR-CONTEXT INTELLIGENCE</p><h2>ASK GPIR · ${escapeHtml(pair.base)}/${escapeHtml(pair.quote)}</h2></div></div><form data-fx-ask-form role="search"><label for="fxi-ask-input">Ask about this currency pair and its approved research</label><div class="fxi-ask-controls"><input id="fxi-ask-input" data-fx-ask-input type="search" maxlength="120" placeholder="FX policy, remittances, market developments…" required><button type="submit">Search evidence</button></div></form><div data-fx-ask-results aria-live="polite"><p>Search verified research and governed intelligence without leaving this FX Smart Card.</p></div></section>
  <nav class="fxi-periods" aria-label="Historical analysis period">${periodButtons}</nav>
  <section class="fxi-analytics-band" aria-label="Historical trend and quick reference">
    <article class="fxi-section fxi-chart-section"><div class="fxi-section-heading"><div><p class="fxi-kicker">OBSERVED REFERENCE FIXINGS</p><h2>${escapeHtml(periodLabel)} trend</h2><small>${escapeHtml(observationWindow)} · moving average overlays when available</small></div><span class="${metrics.status === 'AVAILABLE' ? metrics.changePercent >= 0 ? 'fxi-up' : 'fxi-down' : ''}">${escapeHtml(trend)} · ${escapeHtml(activeChange)}</span></div>
      <div class="fxi-chart-key"><span class="key-rate">This period</span><span class="key-average">Moving averages</span><span class="key-previous">Previous-period close</span></div>
      ${chartSvg(plottedPoints, previousMetrics, pair, allPoints)}
      <p class="fxi-note">Each plotted mark is an actual source observation; dense charts sample bucket first, last, high and low fixings. No missing dates are filled or interpolated.</p>
      <p class="fxi-comparison">${escapeHtml(previousLabel(metrics, previousMetrics))}</p>
    </article>
    <aside class="fxi-quick-grid" aria-label="Quick reference, volatility and trend">
      <article class="fxi-section fxi-converter-card"><p class="fxi-kicker">QUICK CONVERT</p><h2>Reference conversion</h2><label class="fxi-converter">You send (${escapeHtml(pair.base)})<input type="number" min="0" step="any" value="${Number.isFinite(amount) ? escapeHtml(amount) : '1000'}" data-amount></label><strong class="fxi-conversion" data-conversion>${conversion == null ? 'Unavailable' : `${number(conversion, 2)} ${escapeHtml(pair.quote)}`}</strong><small>At reference mid (${escapeHtml(pair.quote)}) · not a transaction quote.</small><p class="fxi-converter-compare">Indicative remittance comparison unavailable — no validated provider quote.</p></article>
      <article class="fxi-section fxi-volatility-card"><div class="fxi-side-heading"><p class="fxi-kicker">VOLATILITY</p><strong>${escapeHtml(currentVolatility)}</strong></div><div class="fxi-volatility-meter${metrics.annualizedVolatility == null ? ' is-unavailable' : ''}" aria-label="Annualised realised volatility ${escapeHtml(currentVolatility)}"><span></span><span></span><span></span><span></span><span></span></div><div class="fxi-volatility-labels"><span>Observed range</span><span>Annualised %</span></div><p class="fxi-note">Computed from ${metrics.status === 'AVAILABLE' ? metrics.returns.length : 0} observed daily log returns.</p></article>
      <article class="fxi-section fxi-trend-card"><span class="fxi-trend-icon" aria-hidden="true">${metrics.status === 'AVAILABLE' ? metrics.changePercent >= 0 ? '↗' : '↘' : '—'}</span><div><p class="fxi-kicker">TREND</p><strong>${metrics.status === 'AVAILABLE' ? `${escapeHtml(trend)} over ${escapeHtml(periodLabel.toLowerCase())}` : 'Trend unavailable'}</strong><small>${metrics.status === 'AVAILABLE' && metrics.movingAverages[50] != null ? `Latest fixing ${currentRate >= metrics.movingAverages[50] ? 'above' : 'below'} its 50-observation average.` : '50-observation average unavailable.'} Descriptive, not a forecast.</small></div></article>
      <div class="fxi-mini-stats" aria-label="Period reference statistics"><span>High <strong>${metrics.status === 'AVAILABLE' ? escapeHtml(rateText(metrics.high.rate, pair)) : 'Unavailable'}</strong></span><span>Low <strong>${metrics.status === 'AVAILABLE' ? escapeHtml(rateText(metrics.low.rate, pair)) : 'Unavailable'}</strong></span><span>Period range <strong>${escapeHtml(activeChange)}</strong></span><span>5Y comparison <strong>${escapeHtml(lastComparable)}</strong></span><span>Daily distribution <strong>${escapeHtml(distribution)}</strong></span></div>
    </aside>
  </section>
  <section class="fxi-section"><div class="fxi-section-heading"><div><p class="fxi-kicker">AVAILABLE HISTORY</p><h2>Where the latest fixing sits — range ladder</h2></div><span>Gold dot = latest fixing · bars = observed period low to high</span></div><div class="fxi-range-list">${rangeLadder(allPoints, anchor, pair)}</div><p class="fxi-note">Each range uses observations actually returned for this pair; maximum history is pair-specific.</p></section>
  <section class="fxi-context-band" aria-label="Daily movement and quote-currency peers">
    <article class="fxi-section fxi-rhythm-card"><div class="fxi-section-heading"><div><p class="fxi-kicker">OBSERVATION-BY-OBSERVATION</p><h2>Rhythm of the year</h2></div></div><details class="fxi-heatmap-details"><summary><span>Movement summary</span><strong>${yearMetrics.status === 'AVAILABLE' ? escapeHtml(`${yearMetrics.distribution.positive} up · ${yearMetrics.distribution.negative} down · ${yearMetrics.distribution.flat} flat`) : 'Unavailable'}</strong><small>${escapeHtml(recentPoints.length)} fixings · ${recentPoints.length ? `${recentPoints[0].date} – ${recentPoints.at(-1).date}` : 'Unavailable'}</small></summary><div class="fxi-expandable-body">${movementHeatmap(allPoints, pair)}</div></details></article>
    <article class="fxi-section fxi-peer-card"><div class="fxi-section-heading"><div><p class="fxi-kicker">${escapeHtml(pair.quote)} PEER PULSE · ${escapeHtml(periodLabel.toUpperCase())}</p><h2>Same-date peer rates</h2></div></div>${peerHtml}<p class="fxi-note">${supplementarySource ? 'Peer comparison is withheld when the limited supplementary archive does not contain equivalent same-date source legs.' : 'Deterministic cross-rates from same-date ECB fixings, not transaction prices.'}</p></article>
  </section>
  <section class="fxi-brief-grid" aria-label="Currency intelligence briefs">
    <div class="fxi-brief-heading"><h2>Intelligence brief</h2><p>${escapeHtml(periodLabel)} window · figures trace to the displayed source series</p></div>
    ${briefCards.map(brief => `<article class="fxi-section fxi-brief-card"><div class="fxi-brief-top"><span class="fxi-brief-number">${brief.number}</span><span class="fxi-brief-type">${escapeHtml(brief.type)}</span></div><h3>${escapeHtml(brief.title)}</h3><div class="fxi-reader-takeaway"><strong>Executive takeaway</strong><p>${escapeHtml(brief.takeaway)}</p></div><details class="fxi-brief-details"><summary>Evidence, detail &amp; sources</summary><div class="fxi-expandable-body"><p>${escapeHtml(brief.body)}</p><p><strong>Evidence</strong>${brief.evidence}</p><p><strong>Source</strong>${brief.source}</p>${brief.number === '03' ? '<div data-fx-country-evidence hidden></div>' : ''}</div></details></article>`).join('')}
  </section>
  <footer class="fxi-provenance"><div><p class="fxi-kicker">DATA PROVENANCE &amp; RESEARCH LIMITS</p><p>Source: ${escapeHtml(history.source)} · ${escapeHtml(availableYears)} · ${allPoints.length} source observations. <a href="${escapeHtml(history.sourceUrl)}" target="_blank" rel="noopener noreferrer">source methodology</a> · <a href="${escapeHtml(history.sourceTermsUrl)}" target="_blank" rel="noopener noreferrer">source terms</a> · <a href="${escapeHtml(history.providerUrl)}" target="_blank" rel="noopener noreferrer">source provider</a>.</p></div><details class="fxi-methodology"><summary>Methodology &amp; archive separation</summary><div class="fxi-expandable-body"><p>${supplementarySource ? 'Supplementary cross-rates are preserved from the existing approved daily reference pipeline and dated GPIR archive. Sparse histories are not extended or described as central-bank history.' : 'Non-EUR pairs are ECB euro-pivot cross-rates formed from same-date reference data.'} No missing observations are filled. Observation dates remain separate from retrieval and GPIR capture timestamps.</p></div></details><p class="fxi-disclaimer">${DISCLAIMER}</p></footer>`;
}

function endpoint(global) {
  const base = global.GPIR_SUPABASE_PUBLIC_CONFIG?.url;
  if (typeof base !== 'string' || !base.trim()) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== 'https:' || !url.hostname.endsWith('.supabase.co')) return null;
    return `${url.origin}${API_PATH}`;
  } catch {
    return null;
  }
}

async function loadHistory(global, pair) {
  const auth = global.GPIRReaderAuth;
  let session;
  try {
    session = auth?.sessionReady ? await auth.sessionReady : null;
  } catch {
    throw new Error('READER_SESSION_UNAVAILABLE');
  }
  if (!session?.user?.id || !session.access_token) throw new Error('SESSION_REQUIRED');
  const generation = responseCacheGeneration;
  const key = `${session.user.id}:${pair.base}/${pair.quote}`;
  const cached = responseCache.get(key);
  if (cached?.expiresAt > Date.now()) {
    responseCache.delete(key);
    responseCache.set(key, cached);
    return { history: cached.value.history, capture: cached.value.gpirCapture,
      captureStatus: cached.value.gpirCaptureStatus, session };
  }
  let request = pendingRequests.get(key);
  if (!request) {
    const base = endpoint(global);
    if (!base) throw new Error('READER_CONFIGURATION_UNAVAILABLE');
    const url = new URL(base);
    url.searchParams.set('fxPair', `${pair.base}/${pair.quote}`);
    request = global.fetch(url, { method: 'GET', cache: 'no-store',
      headers: { authorization: `Bearer ${session.access_token}`,
        accept: 'application/json' } }).then(async response => {
      let payload;
      try { payload = await response.json(); } catch { payload = null; }
      if (!response.ok || payload?.status !== 'OK' || payload.history?.status !== 'AVAILABLE')
        throw new Error(payload?.code || `FX_DATA_HTTP_${response.status}`);
      if (payload.history.pair !== `${pair.base}/${pair.quote}` ||
          !Array.isArray(payload.history.points))
        throw new Error('FX_DATA_INVALID_RESPONSE');
      if (generation !== responseCacheGeneration) throw new Error('SESSION_REQUIRED');
      responseCache.delete(key);
      responseCache.set(key, { value: payload, expiresAt: Date.now() + CACHE_TTL_MS });
      while (responseCache.size > RESPONSE_CACHE_MAX_ENTRIES)
        responseCache.delete(responseCache.keys().next().value);
      return payload;
    }).finally(() => {
      if (pendingRequests.get(key) === request) pendingRequests.delete(key);
    });
    pendingRequests.set(key, request);
  }
  const payload = await request;
  if (generation !== responseCacheGeneration) throw new Error('SESSION_REQUIRED');
  return { history: payload.history, capture: payload.gpirCapture,
    captureStatus: payload.gpirCaptureStatus, session };
}

export function accessMarkup(error, returnTo = '/pages/fx/intelligence.html') {
  const code = error?.message || '';
  const encodedReturnTo = encodeURIComponent(returnTo);
  if (code === 'SESSION_REQUIRED' || code === 'SESSION_INVALID') return `<section class="fxi-access"><h2>Sign in to continue</h2><p>FX Intelligence is available to every authenticated GPIR reader.</p><a href="/reader/sign-in/?returnTo=${encodedReturnTo}">Sign in</a><a href="/reader/create-account/?returnTo=${encodedReturnTo}">Create account</a></section>`;
  const text = code === 'UNSUPPORTED_CURRENCY'
    ? 'This currency is not currently supported by the historical reference source.'
    : code === 'NO_HISTORICAL_OBSERVATIONS'
      ? 'No historical observations are available for this pair. No values have been inferred.'
      : 'The protected reference-data service is temporarily unavailable. Please retry.';
  return `<section class="fxi-access"><h2>FX Intelligence unavailable</h2><p>${escapeHtml(text)}</p><button type="button" data-retry>Retry</button></section>`;
}

function updatePairUrl(global, card, pair, period) {
  if (global.document?.querySelector('gpir-fx-card') !== card) return;
  const returnTo = fxIntelligenceReturnTo(pair, period);
  global.history?.replaceState?.(null, '', returnTo);
}

function updateConverter(root, pair) {
  const amount = Number(root.querySelector('[data-amount]')?.value);
  const latest = Number(root.querySelector('[data-card-root]')?.dataset.latestRate);
  const output = root.querySelector('[data-conversion]');
  const converted = referenceConversion(amount, latest);
  if (output) output.textContent = converted == null
    ? 'Unavailable' : `${number(converted, 2)} ${pair.quote}`;
}

const HTMLElementBase = globalThis.HTMLElement || class {};

class GpirFxCard extends HTMLElementBase {
  static get observedAttributes() { return ['base', 'quote', 'period']; }

  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this.requestNumber = 0;
    this.askRequestNumber = 0;
    this.cardHistory = null;
    this.lastRefreshAt = 0;
    this.onVisibilityChange = () => {
      if (globalThis.document?.visibilityState === 'visible' &&
          Date.now() - this.lastRefreshAt >= AUTO_REFRESH_MS) void this.refresh();
    };
  }

  connectedCallback() {
    if (globalThis.document?.querySelector('gpir-fx-card') === this) {
      const selection = selectionFromSearch(globalThis.location?.search);
      if (selection) {
        this.editingPair = true;
        this.setAttribute('base', selection.base);
        this.setAttribute('quote', selection.quote);
        this.setAttribute('period', selection.period);
        this.editingPair = false;
      }
    }
    if (!this.hasAttribute('period')) this.setAttribute('period', 'M');
    this.refreshTimer = globalThis.setInterval?.(() => {
      if (globalThis.document?.visibilityState !== 'hidden') void this.refresh();
    }, AUTO_REFRESH_MS);
    globalThis.document?.addEventListener?.('visibilitychange', this.onVisibilityChange);
    void this.refresh();
  }

  disconnectedCallback() {
    if (this.refreshTimer != null) globalThis.clearInterval?.(this.refreshTimer);
    this.refreshTimer = null;
    globalThis.document?.removeEventListener?.('visibilitychange', this.onVisibilityChange);
    this.requestNumber++;
    this.askRequestNumber++;
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue !== newValue && this.isConnected && !this.editingPair)
      void this.refresh();
  }

  async refresh() {
    const sequence = ++this.requestNumber;
    this.askRequestNumber++;
    this.lastRefreshAt = Date.now();
    const pair = normalizeFxPair(this.getAttribute('base'), this.getAttribute('quote'));
    const period = PERIODS.some(item => item.id === this.getAttribute('period'))
      ? this.getAttribute('period') : 'M';
    if (!pair) {
      this.shadowRoot.innerHTML = `<link rel="stylesheet" href="/assets/css/fx-intelligence.css?v=20261119b"><section class="fxi-access"><h2>Select a valid currency pair</h2><p>Choose two different three-letter currency codes.</p></section>`;
      return;
    }
    const enteredAmount = Number(this.shadowRoot.querySelector('[data-amount]')?.value);
    const amount = Number.isFinite(enteredAmount) && enteredAmount >= 0 ? enteredAmount : 1000;
    this.shadowRoot.innerHTML = `<link rel="stylesheet" href="/assets/css/fx-intelligence.css?v=20261119b"><p class="fxi-loading" role="status">Verifying reader access and loading ${pair.base}/${pair.quote} reference observations…</p>`;
    try {
      // Editorial research is an independent enrichment. Loading it alongside
      // the protected history removes a sequential request from the card's
      // critical path without changing either data contract.
      const [{ history, capture, captureStatus }, editorialRecords] = await Promise.all([
        loadHistory(globalThis, pair),
        loadPublishedFxEditorial()
      ]);
      if (sequence !== this.requestNumber || !this.isConnected) return;
      this.cardHistory = history;
      this.shadowRoot.innerHTML = `<link rel="stylesheet" href="/assets/css/fx-intelligence.css?v=20261119b"><main class="fxi-card-content" data-card-root data-latest-rate="${escapeHtml(history.points.at(-1)?.rate)}">${buildCardMarkup(history, capture, captureStatus, period, amount, editorialRecords)}</main>`;
      this.bindControls(pair);
      this.bindFxAsk(pair);
      void this.populateCountryEvidence(pair, sequence);
      void this.populatePolicyEvidence(pair, sequence);
    } catch (error) {
      if (sequence !== this.requestNumber || !this.isConnected) return;
      const returnTo = fxIntelligenceReturnTo(pair, period);
      this.shadowRoot.innerHTML = `<link rel="stylesheet" href="/assets/css/fx-intelligence.css?v=20261119b">${accessMarkup(error, returnTo)}`;
      this.shadowRoot.querySelector('[data-retry]')?.addEventListener('click', () => void this.refresh());
    }
  }

  async populateCountryEvidence(pair, sequence) {
    try {
      const evidence = await loadFxCountryEvidence(pair);
      if (!evidence.length || sequence !== this.requestNumber || !this.isConnected) return;
      const target = this.shadowRoot.querySelector('[data-fx-country-evidence]');
      if (!target) return;
      const heading = document.createElement('p');
      heading.textContent = 'Related payments and regulatory evidence by currency jurisdiction';
      const list = document.createElement('ul');
      for (const item of evidence) {
        const li = document.createElement('li');
        const link = document.createElement('a');
        link.href = item.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = item.title;
        const details = [item.country, item.publishedDate || (item.retrievedDate && `Verified ${item.retrievedDate}`)].filter(Boolean);
        li.append(link, document.createTextNode(` · ${details.join(' · ')}`));
        list.append(li);
      }
      target.replaceChildren(heading, list);
      target.hidden = false;
    } catch { /* Reference observations remain available when contextual evidence is unavailable. */ }
  }

  async populatePolicyEvidence(pair, sequence) {
    const countries = [pair.base, pair.quote].map(currency => FX_POLICY_COUNTRIES[currency]).filter(Boolean);
    if (!countries.length) return;
    const origin = globalThis.GPIR_SUPABASE_PUBLIC_CONFIG?.url;
    const results = await Promise.allSettled(countries.map(country => retrievePolicyRateEvidence(origin, country)));
    const records = results.flatMap(result => result.status === 'fulfilled' && result.value ? [result.value] : []);
    if (!records.length || sequence !== this.requestNumber || !this.isConnected) return;
    const target = this.shadowRoot.querySelector('[data-fx-country-evidence]');
    if (!target) return;
    const section = document.createElement('div');
    const heading = document.createElement('p');
    heading.textContent = 'BIS monetary-policy history';
    const list = document.createElement('ul');
    for (const record of records) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = record.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = record.title;
      item.append(link, document.createTextNode(` · ${record.summary}`));
      list.append(item);
    }
    section.append(heading, list);
    target.after(section);
  }

  bindFxAsk(pair) {
    const form = this.shadowRoot.querySelector('[data-fx-ask-form]');
    const input = this.shadowRoot.querySelector('[data-fx-ask-input]');
    const target = this.shadowRoot.querySelector('[data-fx-ask-results]');
    if (!form || !input || !target) return;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const sequence = ++this.askRequestNumber;
      const selectedPeriod = this.getAttribute('period') || 'M';
      const periodLabel = PERIODS.find(item => item.id === selectedPeriod)?.label || 'Monthly';
      const term = input.value.trim().slice(0, 120);
      if (!term) return;
      target.replaceChildren();
      const status = document.createElement('p');
      status.textContent = 'Searching approved GPIR intelligence and research…';
      target.append(status);
      const askContext = { topic: 'FX', currencyPair: pair.base + '/' + pair.quote, period: periodLabel };
      const query = contextualAskQuery(pair.base + '/' + pair.quote + ' ' + term, askContext);
      const origin = globalThis.GPIR_SUPABASE_PUBLIC_CONFIG?.url;
      const validOrigin = typeof origin === 'string' && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(origin);
      let records = null;
      if (validOrigin) {
        try {
          records = await retrieveGovernedEvidence(origin, query, { limit: 10 });
        } catch { records = null; }
      }
      let research = null;
      try {
        const search = globalThis.GPIRContentSearch;
        if (search) { await search.load(); research = search.search(query, {limit:8}); }
      } catch { research = null; }
      if (sequence !== this.askRequestNumber || !this.isConnected) return;
      target.replaceChildren();
      const heading = document.createElement('h3');
      heading.textContent = 'Approved historical intelligence · ' + pair.base + '/' + pair.quote + ' · ' + periodLabel;
      target.append(heading);
      let matching = [];
      if (records === null) {
        const p = document.createElement('p'); p.textContent = 'Governed intelligence is temporarily unavailable. No missing records are inferred.'; target.append(p);
      } else {
        matching = records.filter(item => {
          const text = [item.title,item.summary,item.category,item.pair,item.currencyPair,...(Array.isArray(item.keywords)?item.keywords:[])].filter(Boolean).join(' ').toUpperCase();
          return text.includes(pair.base+'/'+pair.quote) || (text.includes(pair.base) && text.includes(pair.quote));
        });
        if (records.askResponse) Object.defineProperty(matching, 'askResponse', {
          value: records.askResponse, enumerable: false
        });
        const p = document.createElement('p'); p.textContent = matching.length ? matching.length+' currency-pair-relevant records' : 'No approved pair-specific records found in this bounded query.'; target.append(p);
        for (const item of matching) {
          const article = document.createElement('article');
          const url = item.canonicalUrl || item.canonical_url || item.url;
          const link = document.createElement('a');
          link.textContent = item.title || 'Verified intelligence record';
          if (typeof url === 'string' && /^https:\/\//.test(url)) { link.href=url;link.target='_blank';link.rel='noopener noreferrer'; }
          const meta = document.createElement('p');
          meta.textContent = [item.publishedAt || item.published_at,item.sourceName || item.source_name].filter(Boolean).join(' · ');
          article.append(link,meta);target.append(article);
        }
      }
      const evidenceCount = records === null ? null : records.filter(item => {
        const description = [item.title, item.summary, item.category, item.pair, item.currencyPair,
          ...(Array.isArray(item.keywords) ? item.keywords : [])].filter(Boolean).join(' ').toUpperCase();
        return description.includes(pair.base + '/' + pair.quote)
          || (description.includes(pair.base) && description.includes(pair.quote));
      }).length;
      const reference = document.createElement('p');
      const points = this.cardHistory?.pair === pair.base + '/' + pair.quote
        ? pointsForPeriod(this.cardHistory.points, selectedPeriod, this.cardHistory.lastFixingDate) : [];
      const metrics = calculateMetrics(points);
      const description = metrics.status === 'AVAILABLE'
        ? metrics.observations + ' official/approved source observations between ' + metrics.first.date
          + ' and ' + metrics.latest.date + '; ' + pair.base + '/' + pair.quote
          + ' moved ' + percent(metrics.changePercent) + ', with observed low '
          + rateText(metrics.low.rate, pair) + ' and high ' + rateText(metrics.high.rate, pair) + '.'
        : 'Insufficient verified observations for a computed ' + periodLabel.toLowerCase() + ' movement summary.';
      reference.textContent = 'Verified FX history · ' + description;
      target.insertBefore(reference, target.firstChild);
      const response = document.createElement('p');
      response.className = 'fxi-ask-answer';
      const researchCount = research?.total ?? null;
      const previous = calculateMetrics(previousPeriodPoints(this.cardHistory?.points || [],
        selectedPeriod, this.cardHistory?.lastFixingDate));
      const calculated = answerFxQuestion(term, metrics, previous, pair, periodLabel);
      const governed = records === null ? null : summarizeGovernedAsk(term, matching, askContext);
      response.textContent = calculated.answer + ' ' + (governed?.answer ||
        (researchCount === null
          ? 'Approved intelligence and research indexes are temporarily unavailable; no missing evidence is inferred.'
          : 'No approved pair-specific governed intelligence record was available; review the indexed GPIR research below.'));
      target.insertBefore(response, target.firstChild);
      const sourceUrl = this.cardHistory?.sourceUrl;
      if (typeof sourceUrl === 'string' && /^https:\/\//.test(sourceUrl)) {
        const citation = document.createElement('p');
        citation.className = 'fxi-ask-citation';
        const link = document.createElement('a');
        link.href = sourceUrl;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = this.cardHistory.source || 'Verified FX reference-rate source';
        citation.append('Calculation source: ', link, ' · fixing dates and observation count shown above.');
        target.insertBefore(citation, target.firstChild.nextSibling);
      }
      const researchHeading = document.createElement('h3');researchHeading.textContent='Indexed GPIR research';target.append(researchHeading);
      if (research) {
        const p = document.createElement('p');p.textContent=research.total+' matching research sections';target.append(p);
        for (const item of research.results) {
          const article=document.createElement('article');const link=document.createElement('a');
          link.href=item.href;link.textContent=item.pageTitle||item.sectionTitle||'Published GPIR research';
          article.append(link);target.append(article);
        }
      } else {
        const p=document.createElement('p');p.textContent='Published research index is unavailable; no research results are inferred.';target.append(p);
      }
    });
  }

  bindControls(pair) {
    this.shadowRoot.querySelectorAll('[data-period]').forEach(button => {
      button.addEventListener('click', () => {
        this.setAttribute('period', button.dataset.period);
        updatePairUrl(globalThis, this, pair, button.dataset.period);
      });
    });
    for (const [attribute, select] of [
      ['base', this.shadowRoot.querySelector('[data-base]')],
      ['quote', this.shadowRoot.querySelector('[data-quote]')]
    ]) select?.addEventListener('change', () => {
      const base = this.shadowRoot.querySelector('[data-base]')?.value || pair.base;
      const quote = this.shadowRoot.querySelector('[data-quote]')?.value || pair.quote;
      if (!normalizeFxPair(base, quote)) {
        const baseSelect = this.shadowRoot.querySelector('[data-base]');
        const quoteSelect = this.shadowRoot.querySelector('[data-quote]');
        if (baseSelect) baseSelect.value = pair.base;
        if (quoteSelect) quoteSelect.value = pair.quote;
        return;
      }
      this.editingPair = true;
      this.setAttribute('base', base);
      this.setAttribute('quote', quote);
      this.editingPair = false;
      updatePairUrl(globalThis, this, { base, quote }, this.getAttribute('period'));
      void this.refresh();
    });
    this.shadowRoot.querySelector('[data-amount]')?.addEventListener('input', () =>
      updateConverter(this.shadowRoot, pair));
  }

  showSignedOut() {
    this.requestNumber++;
    this.askRequestNumber++;
    this.shadowRoot.innerHTML = `<link rel="stylesheet" href="/assets/css/fx-intelligence.css?v=20261119b">${accessMarkup(new Error('SESSION_REQUIRED'))}`;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('gpir-fx-card'))
  customElements.define('gpir-fx-card', GpirFxCard);

globalThis.addEventListener?.('gpir:reader-signed-out', () => {
  responseCacheGeneration++;
  responseCache.clear();
  pendingRequests.clear();
  globalThis.document?.querySelectorAll('gpir-fx-card').forEach(card =>
    card.showSignedOut());
});
