import {openWorkspace} from './workspaceNavigation'
import {test,expect} from '@playwright/test'

const api='http://127.0.0.1:8001'
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>{
    sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token')
  })
})

for(const width of [1440,390]) test('CMDB impact tab traces dependencies in both directions '+width,async({page})=>{
  await page.setViewportSize({width,height:width===390?844:900})
  const id=Date.now().toString(36)
  const create=async(path:string,data:Record<string,unknown>)=>{
    const res=await page.request.post(api+path,{data})
    expect(res.status(),await res.text()).toBe(201)
    return await res.json()
  }
  const system=await create('/api/objects',{kind:'system',name:'CMDB E2E '+id})
  const vm1=await create('/api/infra',{system_id:system.id,name:'CMDB source '+id,kind:'vm'})
  const vm2=await create('/api/infra',{system_id:system.id,name:'CMDB recipient '+id,kind:'vm'})
  const flow=await create('/api/flows',{source_id:vm1.id,target_id:vm2.id,name:'CMDB test flow '+id,protocol:'HTTPS',port:'443'})

  await page.goto('/')
  await openWorkspace(page,'Компоненты')
  await page.getByRole('combobox',{name:'Система компонентов'}).selectOption(system.id)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
  await page.locator('.react-flow__node').filter({hasText:'CMDB source '+id}).first().click()

  const card=page.getByRole('dialog',{name:'Карточка компонента CMDB source '+id})
  await expect(card).toBeVisible()
  await card.getByRole('tab',{name:'Влияние CMDB'}).click()
  const view=card.getByRole('region',{name:'Анализ влияния CMDB'})
  await expect(view).toBeVisible()
  await expect(view).toContainText('CMDB recipient '+id)
  await expect(view).toContainText('Связь требует проверки')
  await expect(view).toContainText('Потенциальное влияние')
  const target=view.locator('.cmdbImpactItem').filter({hasText:'CMDB recipient '+id})
  await target.getByText('Основания связи (1)').click()
  await expect(target).toContainText('Реестр потоков')
  await expect(target).toContainText('flow:'+flow.id)
  await expect(target).toContainText('CMDB source '+id+' → CMDB recipient '+id)
  await target.getByRole('button',{name:'Открыть КЕ'}).click()
  const recipient=page.getByRole('dialog',{name:'Карточка компонента CMDB recipient '+id})
  await expect(recipient).toBeVisible()
  await recipient.getByRole('tab',{name:'Влияние CMDB'}).click()
  const dependencies=recipient.getByRole('region',{name:'Анализ влияния CMDB'})
  await dependencies.getByRole('combobox',{name:'Направление зависимостей CMDB'}).selectOption('upstream')
  await dependencies.getByRole('combobox',{name:'Глубина CMDB'}).selectOption('1')
  const upstream=dependencies.locator('.cmdbImpactItem').filter({hasText:'CMDB source '+id})
  await expect(upstream).toBeVisible()
  await upstream.getByText('Основания связи (1)').click()
  await expect(upstream).toContainText('flow:'+flow.id)
  await expect(upstream).toContainText('CMDB source '+id+' → CMDB recipient '+id)
  await dependencies.getByRole('combobox',{name:'Направление зависимостей CMDB'}).selectOption('downstream')
  await expect(upstream).toHaveCount(0)
})
