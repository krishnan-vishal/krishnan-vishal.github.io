const INDUSTRY_CATEGORIES = new Set([
    'Cross-Border Payments',
    'Payment Infrastructure',
    'Payments'
]);

const INDUSTRY_SUBCATEGORIES = new Set([
    'Digital Assets / CBDC',
    'Digital Currency / Stablecoins',
    'Market Development',
    'Payment Infrastructure',
    'Payment Services',
    'Remittances',
    'Remittances / Money Transfer',
    'RTP / Instant Payments'
]);

export const MAX_INDUSTRY_RECORDS = 8;

export function isSafeIndustrySourceUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.username && !url.password && !url.port;
    } catch {
        return false;
    }
}

export function selectIndustryRecords(records, limit = MAX_INDUSTRY_RECORDS) {
    if (!Array.isArray(records)) throw new TypeError('Industry records must be an array.');
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_INDUSTRY_RECORDS) {
        throw new RangeError(`Industry record limit must be between 1 and ${MAX_INDUSTRY_RECORDS}.`);
    }

    return records
        .filter(record =>
            record &&
            record.status === 'GPIR_CLASSIFIED' &&
            record.contentStatus === 'CONTENT_VERIFIED' &&
            typeof record.title === 'string' &&
            record.title.trim() &&
            typeof record.summary === 'string' &&
            record.summary.trim() &&
            typeof record.publishedDate === 'string' &&
            /^\d{4}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/.test(record.publishedDate) &&
            (INDUSTRY_CATEGORIES.has(record.category) || INDUSTRY_SUBCATEGORIES.has(record.subCategory)) &&
            typeof record.source?.name === 'string' &&
            record.source.name.trim() &&
            isSafeIndustrySourceUrl(record.source.url)
        )
        .slice()
        .sort((a, b) => b.publishedDate.localeCompare(a.publishedDate))
        .slice(0, limit);
}

function makeIndustryRecord(record) {
    const article = document.createElement('article');
    article.className = 'industry-record';
    article.setAttribute('data-industry-record', '');

    const status = document.createElement('span');
    status.className = 'industry-record-status';
    status.textContent = 'GPIR content-verified';

    const meta = document.createElement('p');
    meta.className = 'industry-record-meta';
    const published = document.createElement('time');
    published.dateTime = record.publishedDate;
    published.textContent = `Source publication: ${record.publishedDate}`;
    const category = document.createElement('span');
    category.textContent = record.category || record.subCategory;
    meta.append(published, category);

    const heading = document.createElement('h3');
    heading.textContent = record.title;
    const summary = document.createElement('p');
    summary.textContent = record.summary;
    const source = document.createElement('a');
    source.className = 'industry-record-source';
    source.href = record.source.url;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = `Source: ${record.source.name}`;

    article.append(status, meta, heading, summary, source);
    return article;
}

async function loadIndustryCard() {
    const status = document.querySelector('[data-industry-status]');
    const container = document.querySelector('[data-industry-records]');
    if (!status || !container) return;

    try {
        const response = await fetch('../../assets/data/announcements.json');
        if (!response.ok) throw new Error(`Industry records request failed with HTTP ${response.status}.`);
        const dataset = await response.json();
        const records = selectIndustryRecords(dataset.records);
        container.replaceChildren(...records.map(makeIndustryRecord));
        status.textContent = records.length
            ? `Showing ${records.length} cited, content-verified GPIR records. Dates are source publication dates.`
            : 'No published, content-verified industry records are available in this repository snapshot.';
    } catch (error) {
        status.textContent = 'Industry records are temporarily unavailable. The related research and directory links remain available.';
        console.error('Unable to load GPIR Industry Card records.', error);
    }
}

if (typeof document !== 'undefined') loadIndustryCard();
