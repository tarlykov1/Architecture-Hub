import {test,expect} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('QA-WORK #164 dense registry preserves exact focus and opens passport at '+width,async({page})=>{
  await page.setViewportSize({width,height:844})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const name='QA-WORK-Selected system',sourceId='dense-selected',targetId='dense-target'
  const objects=[{id:sourceId,name},{id:targetId,name:'QA-WORK-Target system'},
    ...Array.from({length:100},(_,i)=>({id:'dense-extra-'+i,name:'QA-WORK-Unrelated '+i}))]
    .map(item=>({...item,kind:'system',status:'active',description:'DENSE-FIXTURE',attributes:{}}))
  const items=[{id:'dense-vm-src',name:'QA-WORK-Source VM',system_id:sourceId},{id:'dense-vm-dst',name:'QA-WORK-Target VM',system_id:targetId}]
    .map(x=>({...x,kind:'vm',description:'Synthetic',details:{},parent_id:null}))
  const flow={id:'dense-flow',name:'QA-WORK-Dense exchange',source_id:items[0].id,target_id:items[1].id,protocol:'HTTPS',port:'443',security:'TLS',data_description:'Fixture',verification:'assumed',schedule:''}
  const responses:Record<string,unknown>={'/api/objects':objects,'/api/infra':items,'/api/flows':[flow],
    '/api/auth/me':{role:'admin',auth_kind:'development'},'/api/auth/mode':{open_access:false},
    '/api/relations':[{id:'dense-dep',source_id:targetId,target_id:sourceId,kind:'depends_on',description:'Synthetic'}]}
  await page.route('**/api/**',route=>{
    const url=new URL(route.request().url()),path=url.pathname
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/flows?system='+sourceId)
  const registry=page.getByRole('region',{name:'Реестр технических потоков'})
  await expect(registry.locator('tbody tr')).toHaveCount(1)
  await registry.locator('tbody button').first().click()
  await registry.getByRole('link',{name:'На карте'}).first().click()
  await expect(page).toHaveURL(new RegExp('/flows\\?system='+sourceId+'&flow='+flow.id))
  await expect(page.getByRole('status',{name:'Выбранный технический поток'})).toBeVisible()
  await page.goto('/?focus='+sourceId)
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const selected=map.locator('.react-flow__node').filter({hasText:name})
  await expect(selected).toBeVisible()
  await expect(selected).toHaveCSS('border-top-color','rgb(83, 70, 199)')
  const canvas=map.locator('.homeMapGraph')
  await expect.poll(async()=>{
    const rect=await selected.boundingBox(),bounds=await canvas.boundingBox()
    return !!(rect&&bounds&&rect.x>=bounds.x-2&&rect.y>=bounds.y-2&&rect.x+rect.width<=bounds.x+bounds.width+2&&rect.y+rect.height<=bounds.y+bounds.height+2)
  }).toBe(true)
  await page.reload()
  await expect(selected).toBeVisible()
  await expect(selected).toHaveCSS('border-top-color','rgb(83, 70, 199)')
  await selected.click()
  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(passport.getByRole('heading',{name,exact:true})).toBeVisible()
  await expect(passport).toContainText('DENSE-FIXTURE')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
})
