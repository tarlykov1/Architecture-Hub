import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

for(const width of [390,1440]){
  test('resource map selects a system after loading and preserves an explicit choice at '+width,async({page},testInfo)=>{
    await page.setViewportSize({width,height:844})
    await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
    const demo=publicDemoResponse('/api/objects') as {id:string;name:string;kind:string}[]
    const systems=demo.map((item,i)=>({...item,name:['Первая ИС','Явно выбранная ИС'][i]}))
    let withSystems=true
    let release!:()=>void
    const gate=new Promise<void>(resolve=>{release=resolve})
    await page.route('**/api/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/api/auth/me')return route.fulfill({json:{role:'admin',auth_kind:'development'}})
      if(path==='/api/objects'){
        await gate
        return route.fulfill({json:withSystems?[{...systems[0],id:'unrelated',name:'Бизнес-процесс',kind:'process'},...systems]:[]})
      }
      return route.fulfill({json:publicDemoResponse(path)})
    })
    await page.goto('/components?view=resources',{waitUntil:'domcontentloaded'})
    const picker=page.getByLabel('Система компонентов',{exact:true})
    const map=page.getByRole('region',{name:'Ресурсная карта ИС'})
    await expect(map).toHaveCount(0)
    release()
    await expect(picker).toHaveValue(systems[0].id)
    await expect(map.getByRole('heading',{name:systems[0].name})).toBeVisible()
    await picker.selectOption(systems[1].id)
    await expect(map.getByRole('heading',{name:systems[1].name})).toBeVisible()
    await page.reload()
    await expect(picker).toHaveValue(systems[1].id)
    await expect(map.getByRole('heading',{name:systems[1].name})).toBeVisible()
    const quality=page.locator('summary').filter({hasText:'Качество данных'})
    await expect(quality).toContainText('Полнота реестра')
    const selectBox=await picker.boundingBox()
    const qualityBox=await quality.boundingBox()
    const graph=await map.locator('.resourceMap').boundingBox()
    expect(selectBox).not.toBeNull()
    expect(qualityBox).not.toBeNull()
    expect(graph).not.toBeNull()
    testInfo.annotations.push({type:'quality-layout',description:JSON.stringify({width,selectBox,qualityBox,graph})})
    expect(qualityBox!.x).toBeGreaterThanOrEqual(selectBox!.x+selectBox!.width-1)
    expect(qualityBox!.x+qualityBox!.width).toBeLessThanOrEqual(width+1)
    expect(qualityBox!.y+qualityBox!.height).toBeLessThanOrEqual(graph!.y)
    expect(Math.max(qualityBox!.y,selectBox!.y)).toBeLessThan(Math.min(qualityBox!.y+qualityBox!.height,selectBox!.y+selectBox!.height))
    await quality.click()
    await expect(page.locator('.qualityAudit')).toBeVisible()
    await quality.click()

    withSystems=false
    await page.goto('/components?view=resources')
    await expect(page.getByText('Нет доступных информационных систем.',{exact:true})).toBeVisible()
    await expect(picker.locator('option')).toHaveCount(1)
    await expect(map).toHaveCount(0)
  })
}
