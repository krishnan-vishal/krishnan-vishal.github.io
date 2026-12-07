import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: '.',
    testMatch: ['**/*.spec.mjs', '**/pr935-expanded-menu.spec.js'],
    timeout: 60000,
    retries: 0,
    workers: 1,
    use: {
        baseURL: process.env.GPIR_BASE_URL ||
            'https://fintechoisis.com',
        browserName: 'chromium',
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure'
    },
    projects: [
        {
            name: 'desktop',
            use: { viewport: { width: 1440, height: 900 } }
        },
        {
            name: 'mobile',
            use: {
                viewport: { width: 390, height: 844 },
                isMobile: true,
                hasTouch: true
            }
        }
    ]
});
