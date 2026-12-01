import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

export function findChromiumExecutable(environment = process.env) {
    const configured = environment.GPIR_CHROMIUM_PATH
    if (configured) {
        if (!existsSync(configured)) throw new Error(`GPIR_CHROMIUM_PATH does not exist: ${configured}`)
        return configured
    }

    const names = process.platform === 'win32'
        ? ['chrome.exe', 'msedge.exe', 'chromium.exe']
        : ['google-chrome', 'chromium', 'chromium-browser']
    const locator = process.platform === 'win32' ? 'where.exe' : 'which'
    for (const name of names) {
        const located = spawnSync(locator, [name], { encoding: 'utf8', windowsHide: true })
        const candidate = located.status === 0 ? located.stdout.trim().split(/\r?\n/)[0] : ''
        if (candidate && existsSync(candidate)) return candidate
    }

    if (process.platform === 'win32') {
        const roots = [environment['ProgramFiles'], environment['ProgramFiles(x86)'], environment.LOCALAPPDATA]
            .filter(Boolean)
        const candidates = roots.flatMap(root => [
            join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
            join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
            join(root, 'Chromium', 'Application', 'chrome.exe')
        ])
        const found = candidates.find(existsSync)
        if (found) return found
    }
    throw new Error('A headless Chrome, Chromium or Edge executable is required')
}
