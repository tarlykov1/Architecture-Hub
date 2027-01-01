import {expect, test, type Locator} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

const sections = [
  ['/flows?map=logical', 'Потоки и связи'],
  ['/business', 'Бизнес-процессы'],
  ['/systems', 'Системы'],
  ['/networks', 'Сети'],
  ['/decisions', 'Технические решения'],
  ['/incidents', 'Инциденты'],
  ['/knowledge', 'База знаний'],
]

async function controlMetrics(controls: Locator) {
  return controls.evaluateAll(elements => elements.map(element => {
    const {left, right, height} = element.getBoundingClientRect()
    const {fontFamily, fontSize, lineHeight} = getComputedStyle(element)
    return {left, right, height, tag:element.tagName, fontFamily, fontSize, lineHeight, name: element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 40)}
  }))
}

for (const width of [390, 1440]) {
  test('section grid, typography and build badge at '+width+'px', async ({page}) => {
    const height = 900
    await page.setViewportSize({width, height})
    await page.addInitScript(() => sessionStorage.setItem('architecture-hub:access-token:session', 'browser-ci-development-token'))
    await page.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      return route.fulfill({json: path === '/api/auth/me' ? {role: 'admin', auth_kind: 'development', permissions: {decisions: 'write'}} : publicDemoResponse(path)})
    })
    let origin: {x:number, y:number} | undefined
    let family: string | undefined
    for (const [path, name] of sections) {
      await test.step(name, async () => {
        await page.goto(path)
        // The technical decisions panel is keyed by the authenticated
        // profile. Sample geometry only after that profile is rendered. The
        // account button is present but intentionally hidden at 390px.
        await expect(page.locator('.globalHeader button').filter({hasText:/^Пользователи$/})).toHaveCount(1)
        const header = page.locator('header.sectionHeader')
        const title = header.getByRole('heading', {name, exact:true})
        await expect(title).toBeVisible()
        const box = (await title.boundingBox())!
        origin ??= box
        expect.soft(Math.abs(box.x-origin.x), name+' title left').toBeLessThanOrEqual(1)
        expect.soft(Math.abs(box.y-origin.y), name+' title top').toBeLessThanOrEqual(1)
        const titleStyle = await title.evaluate(el => {
          const {fontFamily, fontSize, lineHeight, fontWeight} = getComputedStyle(el)
          return {fontFamily, fontSize, lineHeight, fontWeight}
        })
        family ??= titleStyle.fontFamily
        expect.soft(titleStyle).toEqual({fontFamily:family, fontSize:'18px', lineHeight:'24px', fontWeight:'650'})
        const controls = await controlMetrics(header.locator('button:visible, input:visible, select:visible, summary:visible'))
        expect(controls.length).toBeGreaterThan(0)
        for (const control of controls) {
          expect.soft(control.fontFamily, control.name).toBe(family)
          expect.soft(control.fontSize, control.name).toBe('13px')
          if (control.tag !== 'SELECT') expect.soft(control.lineHeight, control.name).toBe('20px')
          expect.soft(control.height, control.name).toBeGreaterThanOrEqual(32)
          expect(control.left, control.name).toBeGreaterThanOrEqual(-1)
          expect(control.right, control.name).toBeLessThanOrEqual(width+1)
        }
        if (['/business', '/systems', '/networks', '/decisions'].includes(path)) {
          const table = page.locator('table.workspaceTable')
          await expect(table).toHaveCount(1)
          await expect(table).toHaveCSS('font-family', family)
          await expect(table).toHaveCSS('font-size', '13px')
          const heading = table.locator('thead th').first()
          await expect(heading).toHaveCSS('font-size', '12px')
          await expect(heading).toHaveCSS('font-weight', '600')
          if (width === 1440) {
            await expect(heading).toHaveCSS('padding', '8px 16px')
          }
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1)
        const actions = header.locator('.sectionActions .actionButton')
        if (await actions.count()) {
          const action = actions.last()
          const actionBox = (await action.boundingBox())!
          const headerBox = (await header.boundingBox())!
          expect(actionBox.width).toBe(32)
          expect(actionBox.height).toBe(32)
          expect(headerBox.x+headerBox.width-actionBox.x-actionBox.width).toBeLessThanOrEqual(17)
          const tooltip = action.locator('.actionTooltip')
          await expect(tooltip).toBeHidden()
          await action.hover()
          await expect(tooltip).toBeVisible()
          await expect(tooltip).toHaveText((await action.getAttribute('aria-label'))!)
          await page.mouse.move(0,0)
        }
        const badge = page.getByLabel('Версия сборки', {exact:true})
        await expect(badge).toHaveCount(1)
        await expect(badge).toBeVisible()
        await expect(badge).toHaveCSS('position', 'fixed')
        await expect(page.locator('header').getByLabel('Версия сборки')).toHaveCount(0)
        const position = (await badge.boundingBox())!
        const margins = [width-position.x-position.width, height-position.y-position.height]
        for (const margin of margins) {
          expect(margin).toBeGreaterThanOrEqual(0)
          expect(margin).toBeLessThanOrEqual(16)
        }
      })
    }
    await page.goto('/business')
    await page.getByRole('button', {name:'Создать процесс'}).click()
    const form = page.getByRole('dialog', {name:'Редактор бизнес-процесса'}).locator('form')
    for (const tag of ['input', 'select', 'textarea', 'button']) {
      const fields = form.locator(tag+':visible')
      await expect(fields.first()).toBeVisible()
      for (const field of await controlMetrics(fields)) {
        expect.soft(field.fontFamily, tag).toBe(family)
        expect.soft(field.fontSize, tag).toBe('13px')
        if (tag !== 'select') expect.soft(field.lineHeight, tag).toBe('20px')
      }
    }
  })
}
