import { defineConfig, devices } from '@playwright/test'
import { isAbsolute } from 'node:path'

const key = process.env.ARCH_HUB_QA_VIEWER_KEY
const password = process.env.ARCH_HUB_QA_PASSWORD
const temporaryOutput = process.env.ARCH_HUB_QA_OUTPUT
if (!/^synthetic-qa-[a-f0-9]{48}$/.test(key ?? '') || !/^synthetic-pass-[a-f0-9]{48}$/.test(password ?? '') || !temporaryOutput || !isAbsolute(temporaryOutput)) {
  throw new Error('Use scripts/run_synthetic_session_qa.sh to start isolated QA.')
}

export default defineConfig({
  testDir: './synthetic-auth-qa',
  testMatch: ['**/session.spec.ts', '**/named-roles.spec.ts', '**/decision-audit-receipt.spec.ts'],
  forbidOnly: true,
  timeout: 25000,
  retries: 0,
  workers: 1,
  reporter: './synthetic-auth-qa/counts.cjs',
  outputDir: temporaryOutput,
  preserveOutput: 'never',
  use: {
    baseURL: 'http://127.0.0.1:5182',
    browserName: 'chromium',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    serviceWorkers: 'block',
    // No browser proxy, inherited authentication or persistent storage state.
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
})
