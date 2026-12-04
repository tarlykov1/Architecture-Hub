import {expect,test} from '@playwright/test'
import {publicDemoResponse} from '../src/publicDemo'

test('system registry and passport open the same focused logical map',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const systems=['Целевая ИС','Поставщик','Потребитель','Независимая ИС'].map((name,i)=>({
    id:'system-'+i,name,kind:'system',status:'active',attributes:{},
  }))
  const relations=[
    {id:'incoming',source_id:'system-1',target_id:'system-0',kind:'depends_on'},
    {id:'outgoing',source_id:'system-0',target_id:'system-2',kind:'integrates_with'},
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
  await row.getByRole('button',{name:'Схема зависимостей'}).click()
  await expect(page).toHaveURL(/map=logical/)
  await expect(page.getByLabel('Фокус на ИС')).toHaveValue('system-0')
  await expect(nodes).toHaveCount(3)
  await expect(edges).toHaveCount(2)
  await expect(graph.locator('.react-flow__edge[data-id="other"]')).toHaveCount(0)
  await page.reload()
  await expect(nodes).toHaveCount(3)
  await expect(edges).toHaveCount(2)
  await page.getByLabel('Фокус на ИС').selectOption('')
  await expect(nodes).toHaveCount(4)
  await expect(edges).toHaveCount(3)

  await page.goto('/systems')
  await row.getByRole('button',{name:'Целевая ИС'}).click()
  await page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
    .getByRole('button',{name:'Схема зависимостей'}).click()
  await expect(nodes).toHaveCount(3)
  await page.getByLabel('Фокус на ИС').selectOption('system-3')
  await expect(nodes).toHaveCount(1)
  await expect(graph.getByRole('status')).toHaveText('Для выбранной ИС нет зарегистрированных логических связей.')
})
