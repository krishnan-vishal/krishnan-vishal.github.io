import { readFile } from 'node:fs/promises'

const [snapshotPath] = process.argv.slice(2)
if (!snapshotPath) throw Error('Expected a private snapshot of directory, fintech and operational source rows')
const snapshot = JSON.parse(await readFile(snapshotPath, 'utf8'))
const readRepoJson = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))
const trusted = (await readRepoJson('../../assets/data/trusted-sources.json')).registry
const feeds = await readRepoJson('../../sources.json')

function sourceUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null
    try {
        const url = new URL(value.includes('://') ? value : 'https://' + value)
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return null
        return url
    } catch {
        return null
    }
}

const discoveryHosts = new Set(['news.google.com', 'api.gdeltproject.org'])
const host = url => url.hostname.replace(/^www\d*\./, '').replace(/\.$/, '')
const isPublisher = url => !discoveryHosts.has(host(url))
const organization = name => typeof name === 'string'
    ? name.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    : ''

const rows = []
function add(inventory, name, urls, evidence = {}) {
    const publishers = urls.map(sourceUrl).filter(url => url && isPublisher(url))
    const keys = publishers.flatMap(url => [
        'host:' + host(url), 'endpoint:' + host(url) + url.pathname.replace(/\/+$/, '') + url.search
    ])
    const identity = organization(name)
    if (identity && publishers.length) keys.push('name:' + identity)
    rows.push({ inventory, keys: [...new Set(keys)], ...evidence })
}

for (const [name, url] of snapshot.directory) add('directory', name, [url])
for (const [name, url] of snapshot.fintech) add('fintech', name, [url])
for (const [name, url, endpoint, status] of snapshot.operational) {
    add('operational', name, [url, endpoint], { green: status === 'GREEN' })
}
for (const entry of trusted) add('trusted', entry.organization, [
    ...(entry.officialDomains || []), entry.officialAnnouncementUrl
])
for (const [name, feed] of Object.entries(feeds)) add('legacyFeeds', name, [feed.url])

const parent = rows.map((_, index) => index)
const root = index => {
    while (parent[index] !== index) index = parent[index]
    return index
}
const seen = new Map()
for (const [index, row] of rows.entries()) {
    for (const key of row.keys) {
        if (seen.has(key)) parent[root(index)] = root(seen.get(key))
        else seen.set(key, index)
    }
}
const resolved = rows.flatMap((row, index) => row.keys.length ? [{ ...row, group: root(index) }] : [])
console.log(JSON.stringify({
    counts: Object.fromEntries(['directory', 'fintech', 'operational', 'trusted', 'legacyFeeds']
        .map(name => [name, rows.filter(row => row.inventory === name).length])),
    rawRows: rows.length,
    rowsWithPublisherIdentity: resolved.length,
    distinctPublisherGroups: new Set(resolved.map(row => row.group)).size,
    groupsWithGreenRegistryEntry: new Set(resolved.filter(row => row.green).map(row => row.group)).size
}, null, 2))
