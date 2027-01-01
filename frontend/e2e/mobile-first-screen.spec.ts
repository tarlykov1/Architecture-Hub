import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

test('mobile workspaces show the first record or canvas before scrolling',async({page})=>{
  await page.setViewportSize({width:390,height:680})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  await page.route('**/api/**',async route=>{
    const path=new URL(route.request().url()).pathname
    // A delayed collection must not let an empty placeholder pass as a record.
    if(path==='/api/objects')await new Promise(resolve=>setTimeout(resolve,250))
    const data=path==='/api/auth/me'?{role:'admin',auth_kind:'development'}:publicDemoResponse(path)
    return route.fulfill({json:data})
  })
  for(const [path,content,record] of [
    ['/systems','.systemsTable tbody tr:has(button.entityName)','Демо: портал сотрудников'],
    ['/networks','.networkTable tbody tr:has(button.entityName)','DEMO-ZONE'],
    ['/flows?map=flows','.homeMapGraph'],
    ['/topology','.topologyCanvas'],
    ['/','.homeMapGraph'],
  ]){
    await page.goto(path)
    const first=page.locator(content).first()
    await expect(first).toBeVisible()
    if(record)await expect(first.getByRole('button',{name:record,exact:true})).toBeVisible()
    // Rendering may replace a node between a visibility check and geometry read.
    // Never pass on null or on a placeholder; keep the original viewport limit.
    await expect.poll(async()=>{
      const box=await first.boundingBox()
      return box?.y??Infinity
    },{message:path}).toBeLessThan(340)
    expect(await page.evaluate(()=>window.scrollY),path).toBe(0)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth),path).toBeLessThanOrEqual(391)
  }
  await page.goto('/flows?map=flows')
  const area=page.getByRole('button',{name:'Демо: работа с персоналом',exact:true})
  await expect(area).toBeHidden()
  await page.getByText('Фильтры и слои',{exact:true}).click()
  const perspective=page.getByRole('combobox',{name:'Архитектурный ракурс'})
  await expect(perspective).toBeVisible()
  await perspective.selectOption('network')
  await page.getByText('Фильтры и слои',{exact:true}).click()
  await expect(perspective).toBeHidden()
  await expect.poll(async()=> (await page.locator('.homeMapGraph').boundingBox())?.y??Infinity).toBeLessThan(340)
  await page.getByText('Фильтры и слои',{exact:true}).click()
  await expect(perspective).toHaveValue('network')
  await area.click()
  await expect(area).toHaveAttribute('aria-pressed','true')
  await page.getByText('Фильтры и слои · 1',{exact:true}).click()
  await expect(area).toBeHidden()
  await expect(perspective).toBeHidden()
  await expect(page.locator('.homeMapGraph')).toBeInViewport()
})
