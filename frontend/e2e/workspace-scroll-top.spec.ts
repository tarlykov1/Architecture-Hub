import {expect, test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for (const width of [390,1440]) {
  test('long registry returns to its top with navigation still visible at '+width+'px', async ({page})=>{
    await page.setViewportSize({width,height:800})
    await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
    const [sample]=publicDemoResponse('/api/objects') as Record<string,unknown>[]
    const systems=Array.from({length:90},(_,i)=>({...sample,id:'system-'+i,name:'Система '+i}))
    await page.route('**/api/**',route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/api/auth/me')return route.fulfill({json:{role:'admin',auth_kind:'development'}})
      return route.fulfill({json:path==='/api/objects'?systems:publicDemoResponse(path)})
    })
    await page.goto('/systems')
    const registry=page.locator('.systemsTableWrap')
    await expect(registry.locator('tbody tr')).toHaveCount(systems.length)
    const goTop=page.getByRole('button',{name:'Вернуться наверх'})
    await expect(goTop).toBeHidden()
    const header=page.getByRole('banner',{name:'Главная панель Architecture Hub'})
    const initialTop=(await header.boundingBox())?.y
    await registry.evaluate(element=>element.scrollTop=500)
    await expect(goTop).toBeVisible()
    expect((await header.boundingBox())?.y).toBe(initialTop)
    await goTop.focus()
    await expect(goTop.locator('.actionTooltip')).toBeVisible()
    await goTop.press('Enter')
    await expect.poll(()=>registry.evaluate(element=>element.scrollTop)).toBe(0)
    await expect(goTop).toBeHidden()
    await registry.evaluate(element=>element.scrollTop=500)
    await expect(goTop).toBeVisible()
    await header.getByRole('button',{name:'Сети',exact:true}).click()
    await expect(goTop).toBeHidden()
  })
}
