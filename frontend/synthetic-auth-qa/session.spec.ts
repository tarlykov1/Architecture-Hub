import { test, expect } from '@playwright/test'

const viewerKey = process.env.ARCH_HUB_QA_VIEWER_KEY!
const viewerOptions = { headers: { Authorization: 'Bearer ' + viewerKey }, maxRedirects: 0 }

test('isolated API distinguishes anonymous and viewer access', async ({ request }) => {
  const anonymous = await request.get('/api/business/processes')
  expect(anonymous.status()).toBe(401)
  const business = await request.get('/api/business/processes', viewerOptions)
  expect(business.status()).toBe(200)
  expect(Array.isArray(await business.json())).toBe(true)
  const infrastructure = await request.get('/api/network-interfaces', viewerOptions)
  expect(infrastructure.status()).toBe(403)
})

test('synthetic viewer session survives a reload', async ({ page }) => {
  await page.context().route('**/*', route =>
    new URL(route.request().url()).origin === 'http://127.0.0.1:5182'
      ? route.continue()
      : route.abort(),
  )
  // Seed the current tab once. Reload must use retained session storage, not a second init script.
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Войти в рабочее пространство' })).toBeVisible()
  await page.evaluate((key) => sessionStorage.setItem('architecture-hub:access-token:session', key), viewerKey)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('button', { name: 'Выйти', exact: true })).toBeVisible()
})
