import {readFile} from 'node:fs/promises'
import {expect,test,type APIRequestContext,type Page} from '@playwright/test'

const base='http://127.0.0.1:8001/api'
async function create(request:APIRequestContext,path:string,data:object){
 const response=await request.post(base+path,{data})
 expect(response.status(),await response.text()).toBe(201)
 return (await response.json()) as {id:string;name:string}
}
async function openNetworks(page:Page){
 await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
 await page.goto('/')
 await page.getByRole('navigation',{name:'Разделы архитектуры'}).getByRole('button',{name:'Сети',exact:true}).click()
 return page.getByRole('navigation',{name:'Представления сетей'})
}

for(const width of [1440,390]){
 test(`VM network matrix uses only NIC membership, scopes CSV and leaves data unchanged at ${width}px`,async({page,request})=>{
  await page.setViewportSize({width,height:900})
  const unique='QA-MATRIX-'+crypto.randomUUID().slice(0,8)
  const system=await create(request,'/objects',{name:unique,kind:'system'})
  const vm=await create(request,'/infra',{name:'Основная '+unique,kind:'vm',system_id:system.id})
  const empty=await create(request,'/infra',{name:'Без NIC '+unique,kind:'vm',system_id:system.id})
  const networkName='Контур '+unique
  const vlan=await create(request,'/networks',{name:networkName,kind:'vlan'})
  const vrf=await create(request,'/networks',{name:'Магистраль '+unique,kind:'vrf'})
  const hidden=await create(request,'/networks',{name:'Без привязки '+unique,kind:'vlan'})
  const nic1=await create(request,'/network-interfaces',{item_id:vm.id,name:'eth0',vlan_id:vlan.id,vrf_id:vrf.id})
  const nic2=await create(request,'/network-interfaces',{item_id:vm.id,name:'eth1',vlan_id:vlan.id})
  const board=await request.put(base+'/board/layout/'+system.id,{data:{positions:{
   ['network:'+hidden.id]:{x:40,y:40,width:540,height:340},
   [empty.id]:{x:80,y:90},
  }}})
  expect(board.status(),await board.text()).toBe(200)

  const mutations:string[]=[]
  page.on('request',req=>{if(req.url().includes('/api/')&&!['GET','HEAD','OPTIONS'].includes(req.method()))mutations.push(req.url())})
  const nav=await openNetworks(page)
  await nav.getByRole('button',{name:'ВМ × сети',exact:true}).click()
  const matrix=page.getByRole('region',{name:'Матрица ВМ × сети',exact:true})
  await matrix.getByRole('textbox',{name:'Поиск ВМ или ИС'}).fill('  '+unique.toLowerCase()+'  ')
  const table=matrix.getByRole('table')
  await expect(table.getByRole('columnheader',{name:'VLAN '+networkName,exact:true})).toBeVisible()
  await expect(table.getByRole('columnheader',{name:'VRF '+vrf.name,exact:true})).toBeVisible()
  await expect(table.getByRole('columnheader',{name:new RegExp(hidden.name)})).toHaveCount(0)
  const row=table.getByRole('row').filter({has:page.getByRole('rowheader',{name:vm.name,exact:true})})
  await expect(row.getByText('eth0',{exact:true})).toHaveCount(2)
  await expect(row.getByText('eth1',{exact:true})).toHaveCount(1)
  await expect(table.getByRole('rowheader',{name:empty.name,exact:true})).toBeVisible()
  await expect(matrix.getByText('ВМ: 2 · Сети: 2 · Привязки ВМ к сетям: 2')).toBeVisible()
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+2)

  await page.getByRole('combobox',{name:'Тип сети'}).selectOption('vlan')
  await expect(table.getByRole('columnheader',{name:'VRF '+vrf.name,exact:true})).toHaveCount(0)
  await expect(matrix.getByText('ВМ: 2 · Сети: 1 · Привязки ВМ к сетям: 1')).toBeVisible()
  const waiting=page.waitForEvent('download')
  await matrix.getByRole('button',{name:'Скачать CSV'}).click()
  const download=await waiting
  expect(download.suggestedFilename()).toBe('architecture-hub-vm-networks.csv')
  const csv=await readFile((await download.path())!,'utf8')
  expect(csv.trimEnd().split('\r\n')).toHaveLength(4)
  expect(csv).toContain(`"${vlan.id}";"VLAN";"${networkName}";"${nic1.id}";"eth0";"Сетевой интерфейс"`)
  expect(csv).toContain(`"${vlan.id}";"VLAN";"${networkName}";"${nic2.id}";"eth1";"Сетевой интерфейс"`)
  expect(csv).toContain('Нет указанных привязок в текущем фильтре')
  expect(csv).not.toContain(vrf.id)
  expect(csv).not.toContain(hidden.id)
  await nav.getByRole('button',{name:'Реестр',exact:true}).click()
  await expect(matrix).toHaveCount(0)
  expect(mutations).toEqual([])
 })
}

test('network-only role sees the registry without the VM matrix',async({page})=>{
 await page.route('**/api/auth/me',route=>route.fulfill({json:{
  id:'3fab1f1b-54a2-412f-91c2-a67885ea28d6',username:'network.reader',display_name:'Network reader',
  role:'viewer',auth_kind:'named_user',permissions:{systems:'read',networks:'read'}
 }}))
 await page.route('**/api/infra',route=>route.fulfill({status:403,json:{detail:'Insufficient permissions'}}))
 const nav=await openNetworks(page)
 await expect(nav.getByRole('button',{name:'Реестр',exact:true})).toBeVisible()
 await expect(nav.getByRole('button',{name:'ВМ × сети',exact:true})).toHaveCount(0)
})
