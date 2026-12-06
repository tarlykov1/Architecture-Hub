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
  await register.getByRole('button',{name:'Потребитель',exact:true}).click()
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

test('logical register creates and reverses a relation and shows the chain on the map',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const systems=['Целевая ИС','Поставщик','Источник данных'].map((name,i)=>({id:'system-'+i,name,kind:'system',status:'active',attributes:{}}))
  type Rel={id:string;source_id:string;target_id:string;kind:string;description:string}
  let rows:Rel[]=[{id:'second',source_id:'system-1',target_id:'system-2',kind:'depends_on',description:''}]
  await page.route('**/api/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path==='/api/relations'&&req.method()==='POST'){
      const row={...req.postDataJSON(),id:'first'}
      rows=[...rows,row]
      return route.fulfill({status:201,json:row})
    }
    if(path==='/api/relations/first'&&req.method()==='PUT'){
      const row={...req.postDataJSON(),id:'first'}
      rows=rows.map(r=>r.id===row.id?row:r)
      return route.fulfill({json:row})
    }
    const responses:Record<string,unknown>={
      '/api/auth/me':{role:'admin',auth_kind:'development'},
      '/api/objects':systems,'/api/relations':rows,
    }
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/flows?map=logical&view=register&system=system-0')
  const graph=page.getByRole('region',{name:'Главная карта архитектуры'})
  await graph.getByRole('button',{name:'Создать связь'}).click()
  let editor=page.getByRole('dialog',{name:'Создать логическую связь'})
  await editor.getByLabel('ИС-источник').selectOption('system-0')
  await editor.getByRole('combobox',{name:/^Целевая ИС/}).selectOption('system-1')
  await expect(editor.getByRole('status')).toHaveText('«Целевая ИС» зависит от «Поставщик»')
  await editor.getByRole('button',{name:'Сохранить связь'}).click()
  await expect(editor).toHaveCount(0)
  const created=graph.getByRole('button',{name:'Изменить связь: Целевая ИС → Поставщик'})
  await expect(created).toBeVisible()
  const upstream=graph.getByRole('button',{name:'От чего зависит'})
  const downstream=graph.getByRole('button',{name:'Что зависит от неё'})
  await upstream.click()
  await graph.getByRole('checkbox',{name:'Включить цепочки зависимостей'}).check()
  await graph.getByText('Косвенные зависимости (1)',{exact:true}).click()
  await graph.getByText('Источник данных · от неё зависит выбранная ИС',{exact:true}).click()
  await expect(graph.getByText('Целевая ИС → Поставщик → Источник данных',{exact:true})).toBeVisible()
  await graph.getByRole('textbox',{name:'Поиск на карте'}).fill('Поставщик')
  await expect(upstream).toHaveAttribute('aria-pressed','true')
  await expect(created).toBeVisible()
  await graph.getByRole('textbox',{name:'Поиск на карте'}).fill('')
  await created.click()
  editor=page.getByRole('dialog',{name:'Изменить логическую связь'})
  await editor.getByRole('button',{name:'Развернуть направление'}).click()
  await expect(editor.getByRole('status')).toHaveText('«Поставщик» зависит от «Целевая ИС»')
  await editor.getByRole('button',{name:'Сохранить связь'}).click()
  await expect(editor).toHaveCount(0)
  await expect(graph.getByRole('table',{name:'Реестр логических связей'})).toHaveCount(0)
  await downstream.click()
  await expect(graph.getByRole('button',{name:'Изменить связь: Поставщик → Целевая ИС'})).toBeVisible()
  await page.reload()
  await expect(downstream).toHaveAttribute('aria-pressed','true')
  await graph.getByRole('button',{name:'Схема',exact:true}).click()
  await expect(graph.locator('.react-flow__edge[data-id="first"] .react-flow__edge-path')).toHaveAttribute('marker-end',/^url/)
})

test('logical-relation draft survives cancelling Back and closes only after confirmed traversal',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const systems=['Целевая ИС','Поставщик'].map((name,i)=>({id:'draft-system-'+i,name,kind:'system',status:'active',attributes:{}}))
  const relation={id:'draft-rel',source_id:systems[0].id,target_id:systems[1].id,kind:'depends_on',description:'Сохранённый комментарий'}
  let writes=0
  await page.route('**/api/**',route=>{
    const request=route.request(),path=new URL(request.url()).pathname
    if(request.method()!=='GET')writes++
    const responses:Record<string,unknown>={
      '/api/auth/me':{role:'admin',auth_kind:'development'},
      '/api/objects':systems,'/api/relations':[relation],
    }
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/flows?map=logical&view=register&system='+systems[0].id)
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const change=map.getByRole('button',{name:'Изменить связь: Целевая ИС → Поставщик',exact:true})
  await map.getByRole('button',{name:'От чего зависит',exact:true}).click()
  await expect(page).toHaveURL(/dependency=upstream/)
  await change.click()
  const editor=page.getByRole('dialog',{name:'Изменить логическую связь',exact:true})
  const comment=editor.getByRole('textbox',{name:'Комментарий',exact:true})
  await expect(comment).toHaveValue(relation.description)
  await comment.fill('Несохранённое описание')
  const navigate=async(direction:'back'|'forward',accept:boolean)=>{
    const confirm=page.waitForEvent('dialog',{timeout:4500}).then(async prompt=>{
      expect(prompt.message()).toContain('несохранённые изменения')
      if(accept)await prompt.accept();else await prompt.dismiss()
    })
    await Promise.all([confirm,direction==='back'?page.goBack():page.goForward()])
  }
  await navigate('back',false)
  await expect(page).toHaveURL(/dependency=upstream/)
  await expect(comment).toHaveValue('Несохранённое описание')
  await navigate('back',true)
  await expect(page).not.toHaveURL(/dependency=/)
  await expect(editor).toHaveCount(0)
  await change.click()
  await expect(comment).toHaveValue(relation.description)
  await comment.fill('Второй черновик')
  await navigate('forward',false)
  await expect(page).not.toHaveURL(/dependency=/)
  await expect(comment).toHaveValue('Второй черновик')
  await comment.fill(relation.description)
  // With the exact initial values restored, Forward must not ask to discard.
  let cleanPrompt=false
  page.once('dialog',async prompt=>{cleanPrompt=true;await prompt.dismiss()})
  await page.goForward()
  await expect(page).toHaveURL(/dependency=upstream/)
  await expect(editor).toHaveCount(0)
  expect(cleanPrompt).toBe(false)
  expect(writes).toBe(0)
})
