import { expect, test, type Page } from '@playwright/test'
import { inventoryPassport, waitForPublicInventory } from '../live-qa/public-readiness'

const origin = 'http://127.0.0.1:41783'

async function syntheticRegistry(page: Page, endpoint: '/api/objects' | '/api/infra', responseStatus: number, rows: unknown[]) {
  await page.route(origin + '/', route => route.fulfill({
    contentType: 'text/html',
    body: `<main><p role="status">Empty</p></main><script>
      fetch('${endpoint}').then(response => response.ok ? response.json() : []).then(rows => {
        if (!rows.length) return
        setTimeout(() => {
          const main = document.querySelector('main');
          main.innerHTML = '<button type="button">Open passport</button>';
          main.querySelector('button').onclick = () => {
            main.insertAdjacentHTML('beforeend', '<p role="dialog">Passport opened</p>');
          };
        }, 800);
      })
    </script>`,
  }))
  await page.route(origin + endpoint, route => route.fulfill({ status: responseStatus, json: rows }))
}

for (const endpoint of ['/api/objects', '/api/infra'] as const) {
  test(endpoint + ' waits for a populated registry rather than accepting its initial empty state', async ({ page }) => {
    await syntheticRegistry(page, endpoint, 200, [{ id: 'synthetic-01' }])
    const [population] = await Promise.all([waitForPublicInventory(page, endpoint), page.goto(origin)])
    expect(population).toBe('populated')
    const action = page.getByRole('button', { name: 'Open passport' })
    const empty = page.getByRole('status', { name: '' })
    await expect(empty).toBeVisible()
    expect(await action.count()).toBe(0)
    expect(await inventoryPassport(population, action, empty)).toBe(true)
    await expect(page.getByRole('dialog')).toHaveText('Passport opened')
  })
}

for (const responseStatus of [200, 403]) {
  test('settled empty inventory or permission denial does not open a passport: ' + responseStatus, async ({ page }) => {
    await syntheticRegistry(page, '/api/objects', responseStatus, [])
    const [population] = await Promise.all([waitForPublicInventory(page, '/api/objects'), page.goto(origin)])
    expect(population).toBe('empty')
    expect(await inventoryPassport(population, page.getByRole('button'), page.getByRole('status'))).toBe(false)
  })
}

test('a failed public inventory request cannot pass for an empty registry', async ({ page }) => {
  await syntheticRegistry(page, '/api/objects', 500, [])
  await expect(Promise.all([waitForPublicInventory(page, '/api/objects'), page.goto(origin)])).rejects.toThrow('must return a usable public response')
})
