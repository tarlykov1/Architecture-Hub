import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

test('system registry and passport open the same focused logical map',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const systems=['Целевая ИС','Поставщик','Потребитель','Интеграция','Независимая ИС'].map((name,i)=>({
    id:'system-'+i,name,kind:'system',status:'active',attributes:{},
  }))
  const relations=[
    {id:'downstream',source_id:'system-2',target_id:'system-0',kind:'depends_on'},
    {id:'upstream',source_id:'system-0',target_id:'system-1',kind:'depends_on'},
    {id:'integration',source_id:'system-0',target_id:'system-3',kind:'integrates_with'},
    {id:'legacy',source_id:'system-3',target_id:'system-0',kind:'data_flow'},
    {id:'other',source_id:'system-1',target_id:'system-2',kind:'depends_on'},
  ]
  const responses:Record<string,unknown>={
    '/api/objects':systems,'/api/relations':relations,
    '/api/auth/me':{role:'admin',auth_kind:'development'},
  }
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/systems')
  const row=page.getByRole('row').filter({hasText:'Целевая ИС'})
  const graph=page.getByRole('region',{name:'Главная карта архитектуры'})
  const nodes=graph.locator('.react-flow__node')
  const edges=graph.locator('.react-flow__edge')
  const edge=(id:string)=>edges.and(graph.locator(`[data-id="${id}"]`))
  const directions=graph.getByRole('group',{name:'Направление зависимостей'})
  const upstream=directions.getByRole('button',{name:'От чего зависит'})
  const downstream=directions.getByRole('button',{name:'Что зависит от неё'})
  const all=directions.getByRole('button',{name:'Все связи'})
  await row.getByRole('button',{name:'Схема зависимостей'}).click()
  await expect(page).toHaveURL(/map=logical/)
  await expect(page.getByLabel('Фокус на ИС')).toHaveValue('system-0')
  await expect(all).toHaveAttribute('aria-pressed','true')
  await expect(nodes).toHaveCount(4)
  await expect(edges).toHaveCount(4)
  await expect(edge('other')).toHaveCount(0)
  for(const id of ['integration','legacy'])await expect(edge(id)).toBeVisible()

  await upstream.click()
  await expect(page).toHaveURL(/dependency=upstream/)
  await expect(nodes).toHaveCount(2)
  await expect(edges).toHaveCount(1)
  await expect(edge('upstream').locator('.react-flow__edge-path')).toHaveAttribute('marker-end',/^url/)
  await expect(nodes.filter({hasText:'Поставщик'})).toBeVisible()

  await downstream.click()
  await expect(page).toHaveURL(/dependency=downstream/)
  await expect(nodes).toHaveCount(2)
  await expect(edges).toHaveCount(1)
  await expect(edge('downstream')).toBeVisible()
  await expect(nodes.filter({hasText:'Потребитель'})).toBeVisible()
  await page.goBack()
  await expect(upstream).toHaveAttribute('aria-pressed','true')
  await expect(edge('upstream')).toBeVisible()
  await page.goForward()
  await expect(downstream).toHaveAttribute('aria-pressed','true')
  await page.reload()
  await expect(downstream).toHaveAttribute('aria-pressed','true')
  await expect(edge('downstream')).toBeVisible()

  const views=graph.getByRole('group',{name:'Представление логических связей'})
  const register=graph.getByRole('table',{name:'Реестр логических связей'})
  await views.getByRole('button',{name:'Реестр'}).click()
  await expect(page).toHaveURL(/view=register/)
  await expect(nodes).toHaveCount(0)
  await expect(register.getByRole('row')).toHaveCount(2)
  await expect(register.getByRole('row').nth(1)).toContainText('Потребитель')
  await register.getByRole('button',{name:'Потребитель'}).click()
  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(passport).toContainText('Потребитель')
  await upstream.click()
  await expect(register.getByRole('row').nth(1)).toContainText('Поставщик')
  await page.reload()
  await expect(views.getByRole('button',{name:'Реестр'})).toHaveAttribute('aria-pressed','true')
  await expect(register.getByRole('row').nth(1)).toContainText('Поставщик')
  await views.getByRole('button',{name:'Схема',exact:true}).click()
  await expect(edge('upstream')).toBeVisible()

  await page.getByLabel('Фокус на ИС').selectOption('')
  await expect(directions).toHaveCount(0)
  await expect(page).not.toHaveURL(/dependency=/)
  await expect(nodes).toHaveCount(5)
  await expect(edges).toHaveCount(5)

  await page.goto('/systems')
  await row.getByRole('button',{name:'Целевая ИС'}).click()
  await page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
    .getByRole('button',{name:'Схема зависимостей'}).click()
  await expect(nodes).toHaveCount(4)
  await expect(all).toHaveAttribute('aria-pressed','true')
  await page.setViewportSize({width:390,height:844})
  await page.getByLabel('Фокус на ИС').selectOption('system-3')
  await upstream.click()
  await expect(graph.getByRole('status')).toHaveText('Для выбранной ИС не указано, от каких систем она зависит.')
  await expect(nodes).toHaveCount(1)
  await views.getByRole('button',{name:'Реестр'}).click()
  await expect(graph.getByRole('status')).toHaveText('Для выбранной ИС не указано, от каких систем она зависит.')
  await expect(register).toHaveCount(0)
  await all.click()
  await expect(register.getByRole('row')).toHaveCount(3)
  await views.getByRole('button',{name:'Схема',exact:true}).click()
  await expect(edges).toHaveCount(2)
  await page.getByLabel('Фокус на ИС').selectOption('system-4')
  await expect(nodes).toHaveCount(1)
  await expect(graph.getByRole('status')).toHaveText('Для выбранной ИС нет зарегистрированных логических связей.')
})
