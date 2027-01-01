import {expect,test} from '@playwright/test'
import {randomUUID} from 'node:crypto'

const api='http://127.0.0.1:8001/api'
for(const width of [1440,390])test('AH-05-04: exact architecture snapshot comparisons at '+width,async({page,request})=>{
 test.setTimeout(90000)
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 const title='QA-Diff-'+randomUUID()
 const create=async(path:string,data:object)=>{
  const r=await request.post(api+path,{data});expect(r.status(),await r.text()).toBe(201)
  return r.json() as Promise<{id:string;name:string;revision:number}>
 }
 const system=await create('/objects',{kind:'system',name:title+' original IS',description:'Original description'})
 const external=await create('/objects',{kind:'system',name:title+' other IS'})
 const vm=await create('/infra',{kind:'vm',name:title+' original VM',system_id:system.id})
 const target=await create('/infra',{kind:'vm',name:title+' target',system_id:external.id})
 const obsolete=await create('/infra',{kind:'vm',name:title+' retired VM',system_id:system.id})
 const flow=await create('/flows',{name:title+' exchange',source_id:vm.id,target_id:target.id,protocol:'HTTPS',port:'443',security:'TLS'})
 const category=await create('/business/categories',{name:title+' category'})
 const process=await create('/business/processes',{name:title+' existing BP',category_id:category.id})
 const newProcess=await create('/business/processes',{name:title+' new BP',category_id:category.id})
 const link=await create('/business/system-links',{system_id:system.id,process_id:process.id,role:'Поддержка'})
 const decision=await create('/technical-decisions',{title,system_id:system.id})
 const url=api+'/technical-decisions/'+decision.id
 const newSystem=randomUUID(),host=randomUUID(),app=randomUUID(),newFlow=randomUUID()
 const response=await request.put(url,{data:{title,expected_revision:decision.revision,proposed_vms:[
  {id:host,name:title+' future host',system_id:newSystem,kind:'vm',x:10,y:20,environment:'Test'},
  {id:app,name:title+' future app',system_id:newSystem,parent_id:host,kind:'application',x:100,y:120,description:'New component'},
 ],proposed_flows:[{id:newFlow,name:title+' new flow',source_id:app,target_id:target.id,protocol:'HTTPS',port:'9443',security:'mTLS',verification:'assumed'}],existing_changes:[
  {id:system.id,kind:'system',action:'update',fields:{name:title+' renamed IS',description:'Planned description'}},
  {id:newSystem,kind:'new_system',action:'create',fields:{name:title+' future IS'}},
  {id:vm.id,kind:'vm',action:'update',fields:{name:title+' renamed VM'}},
  {id:obsolete.id,kind:'vm',action:'remove',fields:{}},
  {id:flow.id,kind:'flow',action:'update',fields:{source_id:app,port:'8443',security:'mTLS'}},
  {id:link.id,kind:'business_link',action:'update',fields:{role:'Учёт'}},
  {id:newProcess.id,kind:'new_business_link',action:'create',fields:{role:'Справочник'}},
 ]}})
 expect(response.status(),await response.text()).toBe(200)
 const saved=await response.json()
 const canonical=async()=>{
  const paths=['/objects','/infra','/flows','/business/system-links']
  const ids=new Set([system.id,external.id,vm.id,target.id,obsolete.id,flow.id,link.id,newSystem,host,app,newFlow])
  return Promise.all(paths.map(async path=>{const r=await request.get(api+path);expect(r.ok()).toBeTruthy();return (await r.json() as {id:string}[]).filter(x=>ids.has(x.id))}))
 }
 const baseline=await canonical()
 const writes:string[]=[]
 page.on('request',r=>{if(r.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method())})
 await page.goto('/decisions')
 await page.getByRole('button',{name:title,exact:true}).click()
 const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
 await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
 const compare=async(kind:string,id:string)=>{
  const details=inspector.locator(`[data-diff-kind="${kind}"][data-diff-id="${id}"]`)
  await expect(details).toHaveCount(1)
  await details.locator('summary').click()
  const region=details.getByRole('region',{name:'Визуальное сравнение архитектуры'})
  await expect(region).toBeVisible()
  const before=region.getByRole('region',{name:'Было (снимок)'})
  const after=region.getByRole('region',{name:'Планируется'})
  return {details,before,after,close:()=>details.locator('summary').click()}
 }
 let c=await compare('system',system.id)
 await expect(c.before).toContainText('Original description');await expect(c.after).toContainText('Planned description');await expect(c.after).toContainText(system.id);await expect(c.after).toContainText('Изменено');await c.close()
 c=await compare('new_system',newSystem);await expect(c.before).toContainText('исходного снимка нет');await expect(c.after).toContainText(newSystem);await c.close()
 c=await compare('vm',vm.id);await expect(c.before).toContainText(title+' original VM');await expect(c.after).toContainText(title+' renamed VM');await expect(c.after).toContainText(vm.id);await c.close()
 c=await compare('vm',obsolete.id);await expect(c.before).toContainText(obsolete.id);await expect(c.after).toContainText('Объект планируется удалить');await expect(c.after).not.toContainText(obsolete.id);await c.close()
 c=await compare('flow',flow.id);await expect(c.before.getByRole('listitem').first()).toContainText(vm.id);await expect(c.after.getByRole('listitem').first()).toContainText(app);await expect(c.after.getByRole('listitem').last()).toContainText(target.id);await expect(c.before).toContainText('443');await expect(c.after).toContainText('8443');await expect(c.after).toContainText('mTLS');await c.close()
 c=await compare('business_link',link.id);await expect(c.before).toContainText(link.id);await expect(c.after).toContainText(process.id);await expect(c.after).toContainText(system.id);await expect(c.before).toContainText('Поддержка');await expect(c.after).toContainText('Учёт');await c.close()
 c=await compare('new_business_link',newProcess.id);await expect(c.before).toContainText('исходного снимка нет');await expect(c.after).toContainText(newProcess.id);await expect(c.after).not.toContainText('ID существующей связи');await c.close()
 c=await compare('vm',app);await expect(c.before).toContainText('исходного снимка нет');await expect(c.after).toContainText(app);await expect(c.after).toContainText(newSystem);await expect(c.after).toContainText(host);await c.close()
 c=await compare('flow',newFlow);await expect(c.before).toContainText('исходного снимка нет');await expect(c.after.getByRole('listitem').first()).toContainText(app);await expect(c.after.getByRole('listitem').last()).toContainText(target.id);await expect(c.after).toContainText('Предполагается');await c.close()
 await page.reload();await page.getByRole('button',{name:title,exact:true}).click();await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
 c=await compare('flow',flow.id);await expect(c.before).toContainText(vm.id);await expect(c.after).toContainText(app);await expect(c.after).toContainText(flow.id)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
 expect(writes).toEqual([])
 expect(await canonical()).toEqual(baseline)
 expect(await (await request.get(url)).json()).toMatchObject({revision:saved.revision,existing_changes:saved.existing_changes,proposed_vms:saved.proposed_vms,proposed_flows:saved.proposed_flows})
})

// Read-only rendering contract for the already filtered server DTO. The actual
// backend scope is independently tested in test_decision_staged_scope.py.
import {publicDemoResponse} from '../src/publicDemo'
for(const width of [1440,390])test('AH-05-04: keyboard comparison of frozen permitted snapshots at '+width,async({page})=>{
 const id='qa-diff-review-'+width,systemId='qa-diff-system-'+width,title='QA-Diff-ReadOnly-'+width
 const source='qa-diff-source',target='qa-diff-target',flow='qa-diff-flow',hidden='qa-diff-hidden'
 const before={name:'Historical system name',description:'Original saved description'}
 const after={name:'Planned system name',description:'Planned saved description'}
 const row={id,title,system_id:systemId,status:'draft',author:'user:other',revision:4,updated_at:'2026-12-01T10:00:00Z',description:'',required_services:[],approvals:[],review_history:[],comments:[],base_changed:true,registry_scope_limited:true,proposed_vms:[],proposed_flows:[],existing_changes:[
  {id:systemId,kind:'system',action:'update',before,after,fields:after},
  {id:flow,kind:'flow',action:'update',before:{name:'Frozen exchange',source_id:source,target_id:target,port:'443',protocol:'HTTPS'},after:{name:'Frozen exchange',source_id:source,target_id:target,port:'8443',protocol:'HTTPS'},fields:{port:'8443'}},
 ]}
 const scope={decisions:'read',systems:'read',infrastructure:'read',flows:'read'}
 const writes:string[]=[]
 await page.setViewportSize({width,height:900})
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.route('**/api/**',route=>{
  const request=route.request(),path=new URL(request.url()).pathname
  if(request.method()!=='GET'){writes.push(request.method());return route.fulfill({status:403,json:{detail:'Read-only fixture'}})}
  const map:Record<string,unknown>={
   '/api/technical-decisions':[row],['/api/technical-decisions/'+id]:row,
   '/api/auth/mode':{open_access:false},'/api/auth/me':{id:'viewer',role:'viewer',auth_kind:'named_user',permissions:scope},
   '/api/objects':[{id:systemId,name:'Current system name',kind:'system',status:'active',description:'',attributes:{}}],
   '/api/infra':[{id:source,name:'Current source name',kind:'vm',system_id:systemId,parent_id:null,description:'',details:{}},{id:target,name:'Current target name',kind:'vm',system_id:systemId,parent_id:null,description:'',details:{}},{id:hidden,name:'Unrelated registry component',kind:'vm',system_id:systemId,parent_id:null,description:'',details:{}}],
   '/api/flows':[{id:flow,name:'Current exchange name',source_id:source,target_id:target,port:'1443',protocol:'HTTPS',data_description:'',security:'unknown',schedule:'',verification:'draft'}],
  }
  return route.fulfill({json:map[path]??publicDemoResponse(path)})
 })
 await page.goto('/decisions')
 await page.getByRole('button',{name:title,exact:true}).click()
 const inspector=page.getByRole('complementary',{name:'Карточка технического решения'})
 await inspector.getByRole('button',{name:'Изменения',exact:true}).click()
 const changes=inspector.getByRole('region',{name:'Изменения технического решения'})
 await expect(changes).toContainText('Это не полный список.')
 await expect(changes.getByRole('button',{name:'Изменить план'})).toHaveCount(0)
 await expect(changes.getByRole('button',{name:'Отменить план'})).toHaveCount(0)
 await expect(changes.locator('.architectureDiff')).toHaveCount(2)
 const details=changes.locator(`[data-diff-kind="system"][data-diff-id="${systemId}"]`)
 const summary=details.locator('summary')
 await summary.focus();await expect(summary).toBeFocused();await page.keyboard.press('Enter')
 const visual=details.getByRole('region',{name:'Визуальное сравнение архитектуры'})
 await expect(visual.getByRole('region',{name:'Было (снимок)'})).toContainText(before.name)
 await expect(visual.getByRole('region',{name:'Планируется'})).toContainText(after.name)
 await expect(visual).not.toContainText('Current system name')
 await page.keyboard.press('Space');await expect(visual).toHaveCount(0);await expect(summary).toBeFocused()
 const flowDetails=changes.locator(`[data-diff-kind="flow"][data-diff-id="${flow}"]`)
 await flowDetails.locator('summary').focus();await page.keyboard.press('Enter')
 const comparison=flowDetails.getByRole('region',{name:'Визуальное сравнение архитектуры'})
 await expect(comparison).toContainText('Названия объектов по ссылкам актуальные')
 await expect(comparison.getByRole('region',{name:'Было (снимок)'})).toContainText('443')
 await expect(comparison.getByRole('region',{name:'Планируется'})).toContainText('8443')
 await expect(comparison).not.toContainText('1443')
 await expect(comparison).toContainText('Frozen exchange');await expect(comparison).not.toContainText('Current exchange name')
 await expect(comparison).toContainText(source);await expect(comparison).toContainText('Current source name')
 await expect(comparison).not.toContainText(hidden);await expect(changes.locator(`[data-diff-id="${hidden}"]`)).toHaveCount(0)
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)
 expect(writes).toEqual([])
})
