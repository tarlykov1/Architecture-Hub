import { expect, type Locator, type Page } from '@playwright/test'

export const publicReadinessMs = 15_000

// The application initially renders empty collections before its requests finish.
// Use the browser's own anonymous GET to decide if an empty state is legitimate.
export async function waitForPublicInventory(page: Page, endpoint: '/api/objects' | '/api/infra') {
  const response = await page.waitForResponse(candidate =>
    candidate.request().method() === 'GET' &&
    new URL(candidate.url()).pathname === endpoint &&
    new URL(candidate.url()).origin === new URL(candidate.request().frame().url()).origin,
    { timeout: publicReadinessMs },
  )
  if (response.status() === 403) return 'empty' // Same read-only fallback as permittedCollection.
  expect(response.ok(), endpoint + ' must return a usable public response').toBe(true)
  const rows: unknown = await response.json()
  expect(Array.isArray(rows), endpoint + ' must return a collection').toBe(true)
  return Array.isArray(rows) && rows.length ? 'populated' : 'empty'
}

export async function inventoryPassport(population: 'empty' | 'populated', action: Locator, empty: Locator) {
  if (population === 'empty') {
    await expect(empty).toBeVisible({ timeout: publicReadinessMs })
    await expect(action).toHaveCount(0)
    return false
  }
  await expect(action).toBeVisible({ timeout: publicReadinessMs })
  await action.click()
  return true
}
