import {randomUUID} from 'node:crypto'
import {expect, test} from '@playwright/test'

const api='http://127.0.0.1:8001'
const regions='/api/diagrams/layer-regions'
type Row={id:string;[key:string]:unknown}
type Region={group_key:string;x:number;y:number;width:number;height:number;revision:number;color:string;members:string[]}
type Audit={id:string;reason:string;changes:Array<{action:string;id:string;before:unknown;after:unknown}>}

test('AH-ACC-002/003: visual regions keep canonical system, network and business identities',async({page})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const name='QA-WORK-Visual-'+randomUUID().slice(0,8)
  const create=async(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.post(api+path,{data})
    expect(response.status(),await response.text()).toBe(201)
    return (await response.json() as Row).id
  }
  const get=async<T>(path:string)=>{
    const response=await page.request.get(api+path)
    expect(response.ok(),await response.text()).toBeTruthy()
    return await response.json() as T
  }
  const put=async<T>(path:string,data:Record<string,unknown>)=>{
    const response=await page.request.put(api+path,{data})
    expect(response.ok(),await response.text()).toBeTruthy()
    return await response.json() as T
  }

  const system=await create('/api/objects',{kind:'system',name})
  const vm=await create('/api/infra',{system_id:system,kind:'vm',name:name+' VM'})
  const vrf=await create('/api/networks',{name:name+' real VRF',kind:'vrf'})
  const vlan=await create('/api/networks',{name:name+' real VLAN',kind:'vlan'})
  const unrelated=await create('/api/networks',{name:name+' visual VLAN',kind:'vlan'})
  const nic=await create('/api/network-interfaces',{item_id:vm,name:'eth0',vrf_id:vrf,vlan_id:vlan})
  const category=await create('/api/business/categories',{name:name+' area'})
  const process=await create('/api/business/processes',{category_id:category,name:name+' process'})
  const link=await create('/api/business/system-links',{process_id:process,system_id:system,role:'consumer'})
  const other=await create('/api/business/categories',{name:name+' second area'})
  const otherProcess=await create('/api/business/processes',{category_id:other,name:name+' second process'})
  const otherLink=await create('/api/business/system-links',{process_id:otherProcess,system_id:system,role:'supporting'})
  const businessKey='business:'+category
  const networkKey='network:'+unrelated
  const layoutPath='/api/board/layout/'+system
  const initial=await put<Region>(regions+'/'+networkKey,{
    x:800,y:800,width:240,height:180,color:'#305090',opacity:0.35,members:[],expected_revision:null,
  })
  const layout=await put(layoutPath,{positions:{[vm]:{x:100,y:120}}})

  const records=[
    ['/api/objects',[system]],['/api/infra',[vm]],
    ['/api/networks',[vrf,vlan,unrelated]],['/api/network-interfaces',[nic]],
    ['/api/business/processes',[process,otherProcess]],['/api/business/system-links',[link,otherLink]],
  ] as const
  const canonical=async()=>await Promise.all(records.map(async([path,ids])=>{
    const rows=await get<Row[]>(path)
    return ids.map(id=>{
      const row=rows.find(item=>item.id===id)
      expect(row,path+' must retain '+id).toBeTruthy()
      return row
    })
  }))
  const before=await canonical()
  expect(before[3][0]).toMatchObject({id:nic,item_id:vm,vrf_id:vrf,vlan_id:vlan})
  expect(before[5][0]).toMatchObject({id:link,process_id:process,system_id:system,role:'consumer'})
  const auditPath='/api/board/audit?limit=200'
  const auditBefore=new Set((await get<Audit[]>(auditPath)).map(item=>item.id))

  await page.goto('/')
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const card=map.locator('.react-flow__node[data-id="'+system+'"]')
  await expect(card).toBeVisible()
  const transform=await card.evaluate(node=>node.style.transform)
  const area=map.getByRole('button',{name:name+' area',exact:true})
  const secondArea=map.getByRole('button',{name:name+' second area',exact:true})
  await area.click()
  await secondArea.click()
  await expect(card.locator('.systemAreaLabel')).toHaveCount(2)
  await expect(card).toHaveCount(1)
  expect(await card.evaluate(node=>node.style.transform)).toBe(transform)

  const edit=map.getByRole('button',{name:'Изменить состав бизнес-областей'})
  const dock=map.getByRole('complementary',{name:'Свойства архитектурной области'})
  await edit.click()
  await dock.getByRole('combobox',{name:'Выбрать архитектурную область'}).selectOption(businessKey)
  const member=dock.getByRole('checkbox',{name,exact:true})
  await expect(member).toBeChecked()
  await member.uncheck()
  await dock.getByLabel('Цвет выбранной области').fill('#515dcc')
  await map.getByRole('button',{name:'Сохранить области'}).click()
  await expect(edit).toBeVisible()
  await expect(card).toHaveCount(1)
  expect(await card.evaluate(node=>node.style.transform)).toBe(transform)

  // The independent overlay moves from outside to across this VM's position.
  // Use the geometry API: the overview UI currently edits only business labels.
  const moved=await put<Region>(regions+'/'+networkKey,{
    x:40,y:50,width:370,height:260,color:'#305090',opacity:0.35,members:[system],
    expected_revision:initial.revision,
  })
  expect(moved).toMatchObject({group_key:networkKey,x:40,y:50,width:370,height:260,revision:2,members:[system]})

  await page.reload()
  await expect(card).toBeVisible()
  await edit.click()
  await dock.getByRole('combobox',{name:'Выбрать архитектурную область'}).selectOption(businessKey)
  await expect(member).not.toBeChecked()
  await expect(dock.getByLabel('Цвет выбранной области')).toHaveValue('#515dcc')
  const persisted=await get<Region[]>(regions)
  expect(persisted.find(row=>row.group_key===networkKey)).toEqual(moved)
  const business=persisted.find(row=>row.group_key===businessKey)
  expect(business).toMatchObject({color:'#515dcc',members:[],revision:1})
  expect(await canonical()).toEqual(before)
  expect(await get(layoutPath)).toEqual(layout)

  const scope=new Set([businessKey,networkKey,system,vm,vrf,vlan,unrelated,nic,process,otherProcess,link,otherLink])
  const changes=(await get<Audit[]>(auditPath)).filter(row=>!auditBefore.has(row.id))
    .flatMap(row=>row.changes).filter(change=>scope.has(change.id))
  expect(changes).toHaveLength(2)
  expect(changes).toEqual(expect.arrayContaining([
    expect.objectContaining({action:'update_architecture_layer_region',id:businessKey,before:null,after:business}),
    expect.objectContaining({action:'update_architecture_layer_region',id:networkKey,before:initial,after:moved}),
  ]))
})
