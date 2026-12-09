import {expect,test} from '@playwright/test'
import {randomUUID} from 'node:crypto'

for(const width of [390,1440])test(`AH-AUD-06: a VM match explains its system and opens one passport at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:850})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const suffix=randomUUID().slice(0,8)
  const owner='QA-WORK-System '+suffix
  const vm='QA-WORK-VM '+suffix
  const other='QA-WORK-Unrelated '+suffix
  const main=await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:owner,kind:'system'}})
  expect(main.status()).toBe(201)
  const system=await main.json()
  expect((await page.request.post('http://127.0.0.1:8001/api/objects',{data:{name:other,kind:'system'}})).status()).toBe(201)
  expect((await page.request.post('http://127.0.0.1:8001/api/infra',{data:{system_id:system.id,name:vm,kind:'vm'}})).status()).toBe(201)

  await page.goto('/')
  const input=page.getByRole('textbox',{name:'Поиск на карте'})
  const results=page.getByRole('region',{name:'Результаты поиска по архитектуре'})
  const inspector=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await input.fill('  '+vm.toLowerCase()+'  ')
  const map=page.locator('.homeMapGraph')
  await expect(map.locator('.react-flow__node').filter({hasText:owner})).toBeVisible()
  await expect(map.locator('.react-flow__node').filter({hasText:other})).toHaveCount(0)
  await expect(results.getByRole('status')).toHaveText('Найденные ИС: 1')
  await expect(results.getByText(owner,{exact:true})).toBeVisible()
  await expect(results.getByText('Совпадение: ВМ '+vm,{exact:true})).toBeVisible()
  const action=results.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+owner})
  const clear=results.getByRole('button',{name:'Очистить поиск'})
  await expect(results.getByRole('button')).toHaveCount(2)
  if(width===390){
    const bounds=(await action.boundingBox())!
    expect(bounds.height).toBeGreaterThanOrEqual(44)
    expect(bounds.x+bounds.width).toBeLessThanOrEqual(width)
  }
  await expect(inspector).toHaveCount(0)
  await clear.focus()
  await page.keyboard.press('Tab')
  await expect(action).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(inspector.getByRole('heading',{name:owner,exact:true})).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(inspector).toHaveCount(0)

  await input.fill(owner)
  await expect(results.getByText('Совпадение:',{exact:false})).toHaveCount(0)
  await expect(action).toBeEnabled()
  await input.fill('missing-'+suffix)
  await expect(results.getByRole('status')).toHaveText('В текущем представлении совпадений нет.')
  await expect(action).toHaveCount(0)
  await clear.focus()
  await page.keyboard.press('Space')
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()
  await expect(results).toHaveCount(0)
  await expect(map.locator('.react-flow__node').filter({hasText:other})).toBeVisible()
})
