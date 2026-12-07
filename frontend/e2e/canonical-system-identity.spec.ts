import {randomUUID} from 'node:crypto'
import {expect,test} from '@playwright/test'

const api='http://127.0.0.1:8001/api'

test('AH-ACC-001: a passport rename follows one system and its four VMs across views',async({page,request})=>{
  test.setTimeout(60_000)
  await page.setViewportSize({width:1440,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))

  const stem='QA-WORK-System-'+randomUUID().slice(0,8)
  const original=stem+' исходная',renamed=stem+' обновлённая'
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json() as {id:string}).id
  }
  const system=await create('/objects',{name:original,kind:'system'})
  const ids:string[]=[]
  for(const suffix of ['web','api','worker','db'])ids.push(await create('/infra',{kind:'vm',system_id:system,name:stem+' '+suffix}))
  const vrf=await create('/networks',{kind:'vrf',name:stem+' VRF'})
  const vlan=await create('/networks',{kind:'vlan',name:stem+' VLAN',parent_id:vrf})
  const nics:string[]=[]
  for(const item_id of ids)nics.push(await create('/network-interfaces',{item_id,name:'eth0',vrf_id:vrf,vlan_id:vlan}))
  const flow=await create('/flows',{name:stem+' обмен',source_id:ids[0],target_id:ids[1],protocol:'HTTPS',port:'443'})
  const category=await create('/business/categories',{name:stem+' область'})
  const process=await create('/business/processes',{name:stem+' процесс',category_id:category})
  await create('/business/system-links',{process_id:process,system_id:system,role:'supporting'})

  const passport=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  const registry=page.locator('.systemsTable')
  const systemButton=(name:string)=>registry.getByRole('button',{name,exact:true})
  const canonicalPassport='/systems?passport='+system
  const node=(id:string)=>page.locator('.react-flow__node[data-id="'+id+'"]')

  await test.step('Open the exact object from the registry and rename it through its KIS passport',async()=>{
    await page.goto('/systems')
    await page.getByRole('textbox',{name:'Фильтр по названию'}).fill(stem)
    await expect(systemButton(original)).toHaveCount(1)
    await systemButton(original).click()
    await expect(page).toHaveURL(new RegExp(canonicalPassport.replace('?','\\?')+'$'))
    await expect(passport.getByRole('heading',{name:original,exact:true})).toBeVisible()
    await passport.getByRole('button',{name:'Редактировать паспорт КИС'}).click()
    const dialog=page.getByRole('dialog',{name:'Редактор паспорта КИС'})
    await dialog.getByRole('textbox',{name:'Название ИС',exact:true}).fill(renamed)
    const pending=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/objects/'+system)
    await dialog.getByRole('button',{name:'Сохранить паспорт'}).click()
    const saved=await pending
    expect(saved.ok(),await saved.text()).toBe(true)
    expect(await saved.json()).toMatchObject({id:system,name:renamed})
    await expect(dialog).toHaveCount(0)
    await expect(systemButton(original)).toHaveCount(0)
    await expect(systemButton(renamed)).toHaveCount(1)
    await expect(passport.getByRole('heading',{name:renamed,exact:true})).toBeVisible()
  })

  await test.step('Reopen the original passport URL and see the updated system in business and component maps',async()=>{
    await page.goto(canonicalPassport)
    await page.reload()
    await expect(passport.getByRole('heading',{name:renamed,exact:true})).toBeVisible()

    await page.goto('/flows?map=business')
    await page.getByRole('textbox',{name:'Поиск на карте'}).fill(stem)
    await expect(node(system)).toHaveCount(1)
    await expect(node(system)).toContainText(renamed)
    await expect(node(system)).toContainText('4 компонентов')
    await expect(node(system)).toContainText('1 бизнес-связей')
    await page.getByRole('button',{name:'Открыть паспорт ИС из поиска: '+renamed,exact:true}).click()
    await expect(passport.getByRole('heading',{name:renamed,exact:true})).toBeVisible()
    await passport.getByRole('button',{name:'Компоненты',exact:true}).click()
    for(const suffix of ['web','api','worker','db'])await expect(passport.getByText(stem+' '+suffix,{exact:true})).toBeVisible()

    await page.goto('/components?system='+system)
    const scope=page.getByRole('combobox',{name:'Система компонентов'})
    await expect(scope).toHaveValue(system)
    await expect(scope.locator('option:checked')).toHaveText(renamed)
    const componentRegistry=page.getByRole('region',{name:'Архитектурный реестр'})
    await expect(componentRegistry.getByRole('cell',{name:renamed,exact:true})).toHaveCount(4)
    await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Схема',exact:true}).click()
    for(const id of ids)await expect(node(id)).toHaveCount(1)
  })

  await test.step('The technical flow and network topology point at the same system and components',async()=>{
    await page.goto('/flows?system='+system+'&flow='+flow)
    const flows=page.getByRole('combobox',{name:'Система потоков'})
    await expect(flows).toHaveValue(system)
    await expect(flows.locator('option:checked')).toHaveText(renamed)
    await expect(page.locator('.react-flow__edge[data-id="'+flow+'"]')).toHaveCount(1)
    for(const id of ids.slice(0,2))await expect(node(id)).toHaveCount(1)

    await page.goto('/topology')
    const networks=page.getByRole('combobox',{name:'Система',exact:true})
    await networks.selectOption(system)
    await expect(networks.locator('option:checked')).toHaveText(renamed)
    for(const id of ids)await expect(page.locator('.topologyCanvas .react-flow__node[data-id^="host:'+id+':"]')).toHaveCount(1)
  })

  const list=async(path:string)=>{
    const response=await request.get(api+path)
    expect(response.ok(),await response.text()).toBe(true)
    return await response.json()
  }
  expect((await list('/objects')).filter((record:{name:string})=>record.name.startsWith(stem)))
    .toEqual([expect.objectContaining({id:system,name:renamed})])
  const components=(await list('/infra')).filter((record:{system_id:string})=>record.system_id===system)
  expect(components).toHaveLength(4)
  expect(components).toEqual(expect.arrayContaining(ids.map(id=>expect.objectContaining({id,system_id:system}))))
  expect((await list('/network-interfaces')).filter((record:{id:string})=>nics.includes(record.id)))
    .toEqual(expect.arrayContaining(nics.map((id,i)=>expect.objectContaining({id,item_id:ids[i],vrf_id:vrf,vlan_id:vlan}))))
  expect((await list('/business/system-links')).filter((record:{process_id:string})=>record.process_id===process))
    .toEqual([expect.objectContaining({process_id:process,system_id:system})])
  expect((await list('/flows')).filter((record:{id:string})=>record.id===flow))
    .toEqual([expect.objectContaining({id:flow,source_id:ids[0],target_id:ids[1]})])
})
