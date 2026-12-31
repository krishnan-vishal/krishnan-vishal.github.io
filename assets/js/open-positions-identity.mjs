import { vacancyExpiryReason } from './open-positions-model.mjs';

const currencySymbols = new Map();

export function currencyMiniature(code) {
    if (!/^[A-Z]{3}$/.test(code || '')) return '';
    if (!currencySymbols.has(code)) {
        const symbol = new Intl.NumberFormat('en', {
            style: 'currency', currency: code, currencyDisplay: 'narrowSymbol'
        }).formatToParts(0).find(part => part.type === 'currency')?.value;
        currencySymbols.set(code, symbol && symbol !== code ? symbol : '¤');
    }
    return `${currencySymbols.get(code)} ${code}`;
}

export function countryFlagPath(code) {
    return /^[A-Z]{2}$/.test(code || '') ? `/assets/icons/flags/${code.toLowerCase()}.svg` : '';
}

export function employerKey(name) {
    return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

export function activeEmployers(records, now) {
    const names = new Map();
    for (const record of records) {
        if (record.accessClass !== 'ENTITLED' || vacancyExpiryReason(record, now)) continue;
        const key = employerKey(record.employer);
        if (key && !names.has(key)) names.set(key, record.employer.trim());
    }
    return [...names].sort(([, left], [, right]) => left.localeCompare(right));
}

// EPC geographical scope v8.0; UK is separately presented. The display
// taxonomy never changes the source region stored or the signed record.
const sepaCodes=new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS NO LI AL AD MD MC ME MK SM RS CH VA'.split(' '));
export function regionGroup(c) {
    if(!c?.countryCode)return '';
    if(c.countryCode==='GB')return 'UK';
    if(sepaCodes.has(c.countryCode))return 'SEPA';
    if(['US','CA'].includes(c.countryCode))return 'NA';
    if(c.countryCode==='MX'||c.region==='LATAM')return 'LATAM';
    if(['SOUTH ASIA','APAC','OCEANIA'].includes(c.region))return 'APAC';
    if(c.region==='GCC / MIDDLE EAST')return 'GCC';
    if(c.region==='CIS')return 'CIS';
    if(c.region==='AFRICA')return 'AF';
    return '';
}
