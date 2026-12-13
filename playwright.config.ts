import { defineConfig, devices } from '@playwright/test'

const baseURL = process.env.E2E_BASE_URL || 'https://localhost'

// Tests that change platform-wide state other specs read; they run alone after everything else.
const GLOBAL = /@global/

// Firefox, WebKit and phones only need the happy path of signing in and out.
const NOT_SMOKE = /auth\/log(?:in|out)\.spec\.ts(?!.*@smoke)/

const BROWSER_SMOKE = [
    '**/auth/login.spec.ts',
    '**/auth/logout.spec.ts',
    '**/auth/remember-me.spec.ts',
    '**/public/index-list.spec.ts',
]

const MOBILE_AUTH = [
    '**/auth/login.spec.ts',
    '**/auth/logout.spec.ts',
    '**/auth/login-brand-contrast.spec.ts',
]

const PHONE_FIT = '**/i18n/phone-fit.spec.ts'

const workers = process.env.E2E_WORKERS
const record = process.env.CI ? 'on-first-retry' : 'retain-on-failure'

export default defineConfig({
    testDir: './e2e/specs',
    outputDir: './e2e/results/artifacts',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    workers: workers
        ? workers.endsWith('%')
            ? workers
            : Number(workers)
        : process.env.CI
          ? 4
          : undefined,
    reporter: process.env.CI
        ? [
              ['list'],
              ['junit', { outputFile: 'e2e/results/junit.xml' }],
              ['html', { outputFolder: 'e2e/results/html', open: 'never' }],
              ['./e2e/support/flaky-reporter.ts'],
          ]
        : 'list',
    globalSetup: './e2e/support/global-setup.ts',
    use: {
        baseURL,
        ignoreHTTPSErrors: true,
        serviceWorkers: 'block',
        actionTimeout: 15_000,
        trace: process.env.CI ? 'retain-on-first-failure' : 'retain-on-failure',
        video: record,
        screenshot: 'only-on-failure',
    },
    projects: [
        {
            name: 'setup',
            testMatch: /^$/,
            teardown: 'settings-serial',
        },
        {
            name: 'desktop-en',
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1440, height: 900 },
                locale: 'en-US',
            },
            dependencies: ['setup'],
            testIgnore: ['**/i18n/**', '**/mobile/**'],
            grepInvert: GLOBAL,
        },
        {
            name: 'mobile-en',
            use: {
                ...devices['Pixel 7'],
                locale: 'en-US',
            },
            dependencies: ['setup'],
            testMatch: ['**/mobile/**', ...MOBILE_AUTH],
            grepInvert: [GLOBAL, NOT_SMOKE],
        },
        {
            name: 'i18n-de',
            use: { ...devices['Desktop Chrome'], locale: 'de-DE' },
            dependencies: ['setup'],
            testMatch: ['**/i18n/**'],
            testIgnore: PHONE_FIT,
        },
        {
            name: 'i18n-nl',
            use: { ...devices['Desktop Chrome'], locale: 'nl-NL' },
            dependencies: ['setup'],
            testMatch: ['**/i18n/**'],
            testIgnore: PHONE_FIT,
        },
        {
            name: 'i18n-fr',
            use: { ...devices['Desktop Chrome'], locale: 'fr-FR' },
            dependencies: ['setup'],
            testMatch: ['**/i18n/**'],
            testIgnore: PHONE_FIT,
        },
        {
            name: 'i18n-es',
            use: { ...devices['Desktop Chrome'], locale: 'es-ES' },
            dependencies: ['setup'],
            testMatch: ['**/i18n/**'],
            testIgnore: PHONE_FIT,
        },
        {
            name: 'phone-de',
            use: {
                ...devices['Pixel 7'],
                viewport: { width: 360, height: 740 },
                locale: 'de-DE',
            },
            dependencies: ['setup'],
            testMatch: PHONE_FIT,
        },
        {
            name: 'firefox-smoke',
            use: { ...devices['Desktop Firefox'], locale: 'en-US' },
            dependencies: ['setup'],
            testMatch: BROWSER_SMOKE,
            grepInvert: NOT_SMOKE,
        },
        {
            name: 'webkit-smoke',
            use: { ...devices['Desktop Safari'], locale: 'en-US' },
            dependencies: ['setup'],
            testMatch: BROWSER_SMOKE,
            grepInvert: NOT_SMOKE,
        },
        {
            name: 'settings-serial',
            use: {
                ...devices['Desktop Chrome'],
                viewport: { width: 1440, height: 900 },
                locale: 'en-US',
            },
            testIgnore: ['**/i18n/**', '**/mobile/**'],
            grep: GLOBAL,
            fullyParallel: false,
            workers: 1,
        },
    ],
})
