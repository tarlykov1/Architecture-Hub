import {openWorkspace} from './workspaceNavigation'
import {expect,test} from '@playwright/test'

test.describe.configure({retries:0})

for(const width of [390,1440])test('AH-QA-14: search is independent across four sections at '+width+'px',async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001'
  const suffix=width+'-'+Date.now()
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json()).id as string
  }
  const system=await create('/api/objects',{name:'QA-WORK-Filter-System-'+suffix,kind:'system'})
  const emptySystem=await create('/api/objects',{name:'QA-WORK-Filter-Empty-'+suffix,kind:'system'})
  const componentName='QA-WORK-Filter-A-'+suffix
  const a=await create('/api/infra',{system_id:system,name:componentName,kind:'vm'})
  const b=await create('/api/infra',{system_id:system,name:'QA-WORK-Filter-B',kind:'vm'})
  const flowName='QA-WORK-Filter-Flow-'+suffix
  await create('/api/flows',{source_id:a,target_id:b,name:flowName})
  const category=await create('/api/business/categories',{name:'QA-WORK-Filter-Category-'+suffix})
  const processName='QA-WORK-Filter-BP-'+suffix
  await create('/api/business/processes',{category_id:category,name:processName})

  await page.goto('/flows')
  const nav=page.getByRole('navigation',{name:'Разделы архитектуры'})
  const search=page.getByRole('textbox',{name:'Фильтр по названию'})
  await expect(search).toBeVisible()
  await search.fill(flowName)
  await expect(page.getByRole('region',{name:'Реестр технических потоков'})).toContainText(flowName)

  await nav.getByRole('button',{name:'Бизнес-процессы',exact:true}).click()
  await expect(search).toHaveValue('')
  await expect(page.getByText(processName,{exact:true})).toBeVisible()
  await search.fill('QA-WORK-no-such-process-'+suffix)
  await expect(page.getByRole('status').filter({hasText:'Бизнес-процессы не найдены'})).toBeVisible()
  await page.getByRole('button',{name:'Сбросить',exact:true}).click()
  await expect(search).toHaveValue('')
  await expect(page.getByText(processName,{exact:true})).toBeVisible()

  await openWorkspace(page,'Потоки')
  await expect(search).toHaveValue(flowName)
  await expect(page.getByRole('region',{name:'Реестр технических потоков'})).toContainText(flowName)

  await nav.getByRole('button',{name:'Системы',exact:true}).click()
  await expect(search).toHaveValue('')
  await expect(page.getByRole('button',{name:'QA-WORK-Filter-System-'+suffix,exact:true})).toBeVisible()
  await search.fill('QA-WORK-Filter-System-'+suffix)
  await openWorkspace(page,'Компоненты')
  const modes=page.getByRole('group',{name:'Представление компонентов'})
  const scope=page.getByLabel('Система компонентов',{exact:true})
  await expect(search).toHaveValue('')
  await modes.getByRole('button',{name:'Реестр',exact:true}).click()
  await scope.selectOption(system)
  const registry=page.getByRole('region',{name:'Архитектурный реестр'})
  await expect(registry.getByRole('button',{name:componentName,exact:true})).toBeVisible()
  const componentQuery='QA-WORK-no-such-component-'+suffix
  await search.fill(componentQuery)
  await expect(registry.getByRole('status')).toHaveText('Компоненты не найдены по выбранным фильтрам.')
  await modes.getByRole('button',{name:'Карточки',exact:true}).click()
  await expect(page.getByRole('status').filter({hasText:'Компоненты не найдены по выбранным фильтрам.'})).toBeVisible()
  await modes.getByRole('button',{name:'Размещение',exact:true}).click()
  await expect(search).toHaveCount(0)
  await modes.getByRole('button',{name:'Реестр',exact:true}).click()
  await expect(search).toHaveValue(componentQuery)
  await nav.getByRole('button',{name:'Системы',exact:true}).click()
  await expect(search).toHaveValue('QA-WORK-Filter-System-'+suffix)
  await openWorkspace(page,'Компоненты')
  await expect(search).toHaveValue(componentQuery)
  await scope.selectOption(system)
  await page.getByRole('button',{name:'Сбросить',exact:true}).click()
  await expect(search).toHaveValue('')
  await expect(scope).toHaveValue(system)
  await scope.selectOption(emptySystem)
  await expect(registry.getByRole('status')).toHaveText('В выбранной ИС пока нет компонентов.')
  await scope.selectOption(system)
  await expect(registry.getByRole('button',{name:componentName,exact:true})).toBeVisible()
  await openWorkspace(page,'Потоки')
  await expect(search).toHaveValue(flowName)
})
