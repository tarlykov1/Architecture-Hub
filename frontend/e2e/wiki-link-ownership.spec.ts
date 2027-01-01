import {test,expect,type Page} from '@playwright/test'
import {randomUUID} from 'node:crypto'
import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('Wiki link response belongs only to its selected canonical entity at '+width,async({page})=>{
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const objects=[{id:'wiki-a',name:'QA-WORK Wiki A'},{id:'wiki-b',name:'QA-WORK Wiki B'}].map(o=>({...o,kind:'system',status:'active',description:'Synthetic',attributes:{}}))
  const linkA={entity_type:'system',entity_id:'wiki-a',id:'link-a',wiki_page_id:101,title:'Article A only',url:'https://wiki.example.test/i/101',wiki_path:'ru/a',relation_type:'documentation'}
  const linkB={entity_type:'system',entity_id:'wiki-b',id:'link-b',wiki_page_id:102,title:'Article B only',url:'https://wiki.example.test/i/102',wiki_path:'ru/b',relation_type:'documentation'}
  let wrongOwner=false
  let releaseA:()=>void=()=>{}, startedA:()=>void=()=>{}
  const pendingA=new Promise<void>(resolve=>{releaseA=resolve})
  const observedA=new Promise<void>(resolve=>{startedA=resolve})
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname
    if(path==='/api/knowledge/links'){
      if(url.searchParams.get('entity_id')==='wiki-a'){
        startedA();await pendingA
        return route.fulfill({json:[linkA]})
      }
      return route.fulfill({json:[wrongOwner?linkA:linkB]})
    }
    const responses:Record<string,unknown>={'/api/objects':objects,'/api/auth/me':{role:'admin',auth_kind:'development'},'/api/auth/mode':{open_access:false},'/api/knowledge/status':{configured:true,public_url:'https://wiki.example.test'}}
    return route.fulfill({json:responses[path]??publicDemoResponse(path)})
  })
  await page.goto('/systems')
  const inspector=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  async function select(name:string){
    await page.locator('.systemsTable').getByRole('button',{name,exact:true}).click()
    await inspector.getByRole('button',{name:'База знаний',exact:true}).click()
  }
  await select(objects[0].name)
  await observedA
  await inspector.getByRole('button',{name:'Закрыть правую панель'}).click()
  await select(objects[1].name)
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toBeVisible()
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toHaveAttribute('href',linkB.url)
  const stale=page.waitForResponse(r=>r.url().includes('entity_id=wiki-a'))
  releaseA();await stale
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  // The pending stale request has now been fulfilled; B's actual content must remain.
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toBeVisible()
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toHaveAttribute('href',linkB.url)
  await expect(inspector.getByRole('link',{name:new RegExp(linkA.title)})).toHaveCount(0)
  wrongOwner=true
  await inspector.getByRole('button',{name:'Обновить ссылки'}).click()
  await expect(inspector.getByRole('alert')).toContainText('Ответ относится к другому объекту')
  await expect(inspector.getByRole('link',{name:new RegExp(linkA.title)})).toHaveCount(0)
  wrongOwner=false
  await inspector.getByRole('button',{name:'Обновить ссылки'}).click()
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toBeVisible()
  await expect(inspector.getByRole('link',{name:new RegExp(linkB.title)})).toHaveAttribute('href',linkB.url)
})

// Keep independent entity UI journeys within the same 30s test budget.
// Even the system/component pair approached that budget on loaded CI runners.
async function wikiFixture(page:Page,width:number){
  await page.setViewportSize({width,height:900})
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const api='http://127.0.0.1:8001',suffix=width+' '+randomUUID()
  const create=async(path:string,data:object)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return response.json()
  }
  const system=await create('/api/objects',{name:'QA-WORK Wiki system '+suffix,kind:'system'})
  const component=await create('/api/infra',{name:'QA-WORK Wiki VM '+suffix,system_id:system.id,kind:'vm'})
  const peer=await create('/api/infra',{name:'QA-WORK Wiki peer '+suffix,system_id:system.id,kind:'vm'})
  const flow=await create('/api/flows',{name:'QA-WORK Wiki flow '+suffix,source_id:component.id,target_id:peer.id})
  const segment=await create('/api/networks',{name:'QA-WORK Wiki zone '+suffix,kind:'zone'})
  const article={id:7890,title:'QA-WORK Synthetic Wiki article',path:'docs/fixture',locale:'ru',wiki_path:'ru/docs/fixture',url:'https://wiki.example.test/i/7890'}
  // Never query a real Wiki service. Link creation/reading/deletion is real on
  // the disposable Architecture Hub SQLite; only the external page list is mocked.
  await page.route('**/api/knowledge/status',route=>route.fulfill({json:{configured:true,public_url:'https://wiki.example.test'}}))
  await page.route('**/api/knowledge/pages?**',route=>route.fulfill({json:[article]}))
  const getLinks=async(kind:string,id:string)=>{
    const response=await page.request.get(api+'/api/knowledge/links?entity_type='+kind+'&entity_id='+id)
    expect(response.ok(),await response.text()).toBe(true)
    return response.json()
  }
  const panel=page.getByRole('region',{name:'Документация Wiki.js'})
  async function attach(kind:string,id:string){
    await expect(panel).toBeVisible()
    await panel.getByRole('textbox',{name:'Поиск статей Wiki.js'}).fill('fixture')
    const result=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/knowledge/pages'&&new URL(r.url()).searchParams.get('query')==='fixture')
    await panel.getByRole('button',{name:'Найти в Wiki.js'}).click()
    expect((await result).status()).toBe(200)
    await expect(panel.getByText(article.title,{exact:true})).toBeVisible()
    await panel.getByRole('button',{name:'+ Связать'}).click()
    await expect(panel.getByText('Статья привязана',{exact:true})).toBeVisible()
    expect(await getLinks(kind,id)).toEqual([expect.objectContaining({entity_type:kind,entity_id:id,wiki_page_id:article.id,wiki_path:article.wiki_path,url:article.url})])
    await expect(panel.getByRole('link',{name:new RegExp(article.title)})).toHaveAttribute('href',article.url)
    await panel.getByRole('button',{name:'Обновить ссылки'}).click()
    await expect(panel.getByRole('link',{name:new RegExp(article.title)})).toHaveAttribute('href',article.url)
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
  }
  return {system,component,peer,flow,segment,article,panel,attach,getLinks,create}
}

for(const width of [1440,390])test('Wiki documentation binds and reloads the selected system at '+width,async({page})=>{
  const {system,article,panel,attach,getLinks}=await wikiFixture(page,width)
  await page.goto('/systems')
  await page.locator('.systemsTable').getByRole('button',{name:system.name,exact:true}).click()
  await page.getByRole('complementary',{name:'Карточка архитектурного объекта'}).getByRole('button',{name:'База знаний',exact:true}).click()
  await attach('system',system.id)
  await page.reload()
  const restored=page.getByRole('complementary',{name:'Карточка архитектурного объекта'})
  await expect(restored.getByRole('heading',{name:system.name,exact:true})).toBeVisible()
  await restored.getByRole('button',{name:'База знаний',exact:true}).click()
  await expect(panel.getByRole('link',{name:new RegExp(article.title)})).toHaveAttribute('href',article.url)
  expect(await getLinks('system',system.id)).toEqual([expect.objectContaining({entity_type:'system',entity_id:system.id,wiki_page_id:article.id,url:article.url})])
})

for(const width of [1440,390])test('Wiki documentation binds the selected component without changing its system link at '+width,async({page})=>{
  const {system,component,article,attach,getLinks,create}=await wikiFixture(page,width)
  await create('/api/knowledge/links',{
    entity_type:'system',entity_id:system.id,wiki_page_id:article.id,wiki_path:article.wiki_path,title:article.title,relation_type:'documentation'
  })
  const before=await getLinks('system',system.id)
  expect(before).toEqual([expect.objectContaining({entity_type:'system',entity_id:system.id,wiki_page_id:article.id,url:article.url})])
  await page.goto('/components?system='+system.id)
  await page.getByRole('group',{name:'Представление компонентов'}).getByRole('button',{name:'Реестр',exact:true}).click()
  await page.getByRole('region',{name:'Архитектурный реестр'}).getByRole('button',{name:component.name,exact:true}).click()
  await page.getByRole('dialog',{name:'Карточка компонента '+component.name}).getByRole('tab',{name:'База знаний'}).click()
  await attach('component',component.id)
  expect(await getLinks('system',system.id)).toEqual(before)
})

for(const width of [1440,390])test('Wiki documentation binds flow and segment and removes only selected segment at '+width,async({page})=>{
  const {system,component,flow,segment,article,panel,attach,getLinks,create}=await wikiFixture(page,width)
  // Seed the two other canonical owners through the real API. Both owners
  // are exercised through the UI in the independent system and component cases.
  for(const [kind,id] of [['system',system.id],['component',component.id]])await create('/api/knowledge/links',{
    entity_type:kind,entity_id:id,wiki_page_id:article.id,wiki_path:article.wiki_path,title:article.title,relation_type:'documentation'
  })
  await page.goto('/flows?system='+system.id)
  await page.getByRole('region',{name:'Реестр технических потоков'}).getByRole('button',{name:flow.name,exact:true}).click()
  await page.getByRole('button',{name:'Документация Wiki.js',exact:true}).click()
  await attach('flow',flow.id)
  await page.goto('/networks')
  await page.getByRole('button',{name:segment.name,exact:true}).click()
  await page.getByRole('button',{name:'Документация Wiki.js',exact:true}).click()
  await attach('segment',segment.id)
  const others=[['system',system.id],['component',component.id],['flow',flow.id]]
  const snapshots=await Promise.all(others.map(async([kind,id])=>{
    const rows=await getLinks(kind,id)
    expect(rows).toEqual([expect.objectContaining({entity_type:kind,entity_id:id,wiki_page_id:article.id,url:article.url})])
    return rows
  }))
  page.once('dialog',dialog=>dialog.accept())
  const deletion=page.waitForRequest(req=>req.method()==='DELETE'&&req.url().includes('/api/knowledge/links/'))
  await panel.getByRole('button',{name:'Убрать связь'}).click()
  const sent=new URL((await deletion).url())
  expect(sent.searchParams.get('entity_type')).toBe('segment')
  expect(sent.searchParams.get('entity_id')).toBe(segment.id)
  await expect(panel.getByText('Связь удалена',{exact:true})).toBeVisible()
  expect(await getLinks('segment',segment.id)).toEqual([])
  for(const [index,[kind,id]] of others.entries())expect(await getLinks(kind,id)).toEqual(snapshots[index])
})
