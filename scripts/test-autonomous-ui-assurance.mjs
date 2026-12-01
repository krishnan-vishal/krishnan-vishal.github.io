import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findChromiumExecutable } from './find-chromium.mjs'

const repositoryRoot = resolve(import.meta.dirname, '..')
const sourceRoot = resolve(process.env.GPIR_UI_SOURCE_ROOT || repositoryRoot)
const screenshotRoot = process.env.GPIR_UI_SCREENSHOT_DIR
    ? resolve(process.env.GPIR_UI_SCREENSHOT_DIR)
    : null
const browser = findChromiumExecutable()
const source = readFileSync(join(sourceRoot, 'index.html'), 'utf8')
const temp = mkdtempSync(join(tmpdir(), 'gpir-ui-assurance-'))
const fixturePath = join(temp, 'index.html')

const measurement = String.raw`(() => {
  const visible = selector => {
    const element = document.querySelector(selector)
    if (!element) return false
    const box = element.getBoundingClientRect()
    const style = getComputedStyle(element)
    return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
  }
  const font = selector => getComputedStyle(document.querySelector(selector)).fontFamily
  const result = {
    viewport: { width: innerWidth, height: innerHeight },
    documentWidth: document.documentElement.scrollWidth,
    canonical: document.querySelector('link[rel="canonical"]')?.href || '',
    visible: {
      header: visible('header.header'),
      alerts: visible('#market-ribbon'),
      hero: visible('#home'),
      commandCentre: visible('#command-centre'),
      dashboardGallery: visible('#dashboard-gallery')
    },
    fonts: {
      body: font('body'),
      navigation: font('#main-nav'),
      hero: font('#home')
    },
    heroHeading: document.querySelector('#home h1')?.textContent?.trim() || ''
  }
  const output = document.createElement('pre')
  output.id = 'gpir-ui-assurance-result'
  output.textContent = btoa(unescape(encodeURIComponent(JSON.stringify(result))))
  document.body.appendChild(output)
})()`

const withoutScripts = source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
const withBase = withoutScripts.replace('<head>', `<head><base href="${pathToFileURL(sourceRoot + sep).href}">`)
const fixture = withBase.replace('</body>', `<script>${measurement}</script></body>`)
writeFileSync(fixturePath, fixture)

function browserArgs(width, height) {
    return [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
        '--allow-file-access-from-files', '--hide-scrollbars', `--window-size=${width},${height}`,
        '--virtual-time-budget=2500'
    ]
}

function inspect(label, width, height) {
    const url = pathToFileURL(fixturePath).href
    const dom = execFileSync(browser, [...browserArgs(width, height), '--dump-dom', url], {
        encoding: 'utf8', timeout: 40000, maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
    })
    const match = dom.match(/<pre id="gpir-ui-assurance-result">([A-Za-z0-9+/=]+)<\/pre>/)
    assert.ok(match, `${label}: browser did not return assurance measurements`)
    const result = JSON.parse(decodeURIComponent(escape(Buffer.from(match[1], 'base64').toString('utf8'))))
    const viewportInRange = width < 600
        ? result.viewport.width >= 495 && result.viewport.width <= 505
        : result.viewport.width >= 1400 && result.viewport.width <= 1440
    assert.ok(viewportInRange, `${label}: unexpected ${result.viewport.width}px CSS viewport`)
    assert.equal(result.canonical, 'https://krishnan-vishal.github.io/', `${label}: canonical path`)
    assert.ok(result.documentWidth <= result.viewport.width + 1,
        `${label}: horizontal overflow ${result.documentWidth}px > ${result.viewport.width}px`)
    for (const [name, state] of Object.entries(result.visible)) assert.equal(state, true, `${label}: ${name} visibility`)
    assert.ok(result.heroHeading.length >= 20, `${label}: substantive hero heading`)
    for (const [name, family] of Object.entries(result.fonts)) {
        assert.ok(family && !/Times New Roman/i.test(family), `${label}: ${name} font consistency`)
    }

    if (screenshotRoot) {
        mkdirSync(screenshotRoot, { recursive: true })
        const screenshot = join(screenshotRoot, `${label}-${basename(sourceRoot)}.png`)
        execFileSync(browser, [...browserArgs(width, height), `--screenshot=${screenshot}`, url], {
            timeout: 40000, stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true
        })
    }
    process.stdout.write(`GPIR UI assurance PASS ${label}: ${JSON.stringify(result)}\n`)
}

try {
    inspect('desktop-1440x900', 1440, 900)
    // Windows Chromium rounds its 500px minimum layout viewport to 504px;
    // Linux Chromium retains the requested 500px width. Both exercise the
    // same approved mobile breakpoint and are accepted above.
    inspect('mobile-500x844', 500, 844)
} finally {
    rmSync(temp, { recursive: true, force: true })
}
