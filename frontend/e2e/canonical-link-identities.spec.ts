import {randomUUID} from 'node:crypto'
import {expect,test,type APIRequestContext} from '@playwright/test'

const api='http://127.0.0.1:8001/api'
type Link={id:string;source_id:string;target_id:string}
type Relation=Link & {kind:string;description:string}
type Flow=Link & {name:string;protocol:string;port:string}

async function create<T extends {id:string}>(request:APIRequestContext,path:string,data:Record<string,unknown>){
  const response=await request.post(api+path,{data})
  expect(response.status(),await response.text()).toBe(201)
  return await response.json() as T
}

test('AH-01-05: logical relationships and technical flows keep distinct IDs and endpoints',async({page,request})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const stem='QA-WORK-Identity-'+randomUUID().slice(0,8)
  const from=stem+' ИС-источник',to=stem+' ИС-получатель'
  const fromVm=stem+' ВМ-источник',toVm=stem+' ВМ-получатель'
  const linkName=stem+' обмен'
  const read=async<T extends {id:string}>(path:string,id:string)=>{
    const response=await request.get(api+path)
    expect(response.ok(),await response.text()).toBe(true)
    const row=(await response.json() as T[]).find(entry=>entry.id===id)
    expect(row,path+' must retain '+id).toBeDefined()
    return row!
  }
  const {id:source}=await create(request,'/objects',{kind:'system',name:from})
  const {id:target}=await create(request,'/objects',{kind:'system',name:to})
  const {id:sourceVm}=await create(request,'/infra',{kind:'vm',system_id:source,name:fromVm})
  const {id:targetVm}=await create(request,'/infra',{kind:'vm',system_id:target,name:toVm})
  const relation=await create<Relation>(request,'/relations',{
    kind:'depends_on',source_id:source,target_id:target,description:linkName,
  })
  const flow=await create<Flow>(request,'/flows',{
    name:linkName,source_id:sourceVm,target_id:targetVm,protocol:'HTTPS',port:'443',
  })
  expect(new Set([source,target,sourceVm,targetVm,relation.id,flow.id]).size).toBe(6)

  const logical='/flows?map=logical&system='+source
  const technical='/flows?system='+source+'&flow='+flow.id
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const logicalEdge=(id:string)=>map.locator('.react-flow__edge[data-id="'+id+'"]')
  const flowMap=page.getByRole('region',{name:'Схема потоков'})
  const flowEdge=(id:string)=>flowMap.locator('.react-flow__edge[data-id="'+id+'"]')
  const endpoints=(container:typeof map,ids:string[])=>Promise.all(ids.map(id=>
    expect(container.locator('.react-flow__node[data-id="'+id+'"]')).toHaveCount(1)))
  const checkTechnical=async()=>{
    await expect(page.getByRole('status',{name:'Выбранный технический поток'})).toContainText(linkName)
    await expect(page.getByRole('status',{name:'Выбранный технический поток'})).toContainText(fromVm+' → '+toVm)
    await expect(flowEdge(flow.id)).toHaveCount(1)
    await expect(flowEdge(relation.id)).toHaveCount(0)
    await endpoints(flowMap,[sourceVm,targetVm])
  }

  await page.goto(logical)
  await expect(logicalEdge(relation.id)).toHaveCount(1)
  await expect(logicalEdge(flow.id)).toHaveCount(0)
  await endpoints(map,[source,target])
  await map.getByRole('button',{name:'Реестр',exact:true}).click()
  await map.getByRole('button',{name:'Изменить связь: '+from+' → '+to,exact:true}).click()
  const edit=page.getByRole('dialog',{name:'Изменить логическую связь'})
  await edit.getByRole('button',{name:'Развернуть направление'}).click()
  await expect(edit.getByRole('combobox',{name:/^ИС-источник/})).toHaveValue(target)
  await expect(edit.getByRole('combobox',{name:/^Целевая ИС/})).toHaveValue(source)
  const pending=page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/relations/'+relation.id)
  await edit.getByRole('button',{name:'Сохранить связь'}).click()
  const saved=await pending
  expect(saved.ok(),await saved.text()).toBe(true)
  const reversed={...relation,source_id:target,target_id:source}
  expect(await saved.json()).toEqual(reversed)
  expect(await read<Flow>('/flows',flow.id)).toEqual(flow)

  await page.goto(technical)
  await checkTechnical()
  await page.reload()
  await checkTechnical()
  // A technical-only change does not update the logical relation or change its UUID.
  const transport=await request.put(api+'/flows/'+flow.id,{data:{...flow,port:'8443'}})
  expect(transport.ok(),await transport.text()).toBe(true)
  expect(await read<Flow>('/flows',flow.id)).toMatchObject({id:flow.id,source_id:sourceVm,target_id:targetVm,port:'8443'})
  expect(await read<Relation>('/relations',relation.id)).toEqual(reversed)

  await page.goto(logical)
  await expect(logicalEdge(relation.id)).toHaveCount(1)
  await expect(logicalEdge(flow.id)).toHaveCount(0)
})

test('AH-01-02: recover from a duplicate logical relation without losing the draft',async({page,request})=>{
  await page.addInitScript(()=>sessionStorage.setItem('architecture-hub:access-token:session','browser-ci-development-token'))
  const stem='QA-WORK-RelationConflict-'+randomUUID().slice(0,8)
  const left=stem+' · Первая ИС',right=stem+' · Вторая ИС'
  const {id:source}=await create(request,'/objects',{kind:'system',name:left})
  const {id:target}=await create(request,'/objects',{kind:'system',name:right})
  const vm=await create(request,'/infra',{kind:'vm',system_id:source,name:stem+' · ВМ'})
  const existing=await create<Relation>(request,'/relations',{
    kind:'depends_on',source_id:source,target_id:target,description:'Уже сохранённая зависимость',
  })
  const readPair=async()=>{
    const res=await request.get(api+'/relations')
    expect(res.ok(),await res.text()).toBe(true)
    return (await res.json() as Relation[]).filter(row=>
      [source,target].includes(row.source_id)&&[source,target].includes(row.target_id))
  }

  await page.goto('/flows?map=logical&view=register&system='+source)
  const map=page.getByRole('region',{name:'Главная карта архитектуры'})
  const register=map.getByRole('table',{name:'Реестр логических связей'})
  const row=(from:string,to:string)=>register.getByRole('button',{name:'Изменить связь: '+from+' → '+to,exact:true})
  await expect(row(left,right)).toBeVisible()
  await map.getByRole('button',{name:'Создать связь',exact:true}).click()
  const editor=page.getByRole('dialog',{name:'Создать логическую связь'})
  const from=editor.getByRole('combobox',{name:/^ИС-источник/})
  const to=editor.getByRole('combobox',{name:/^Целевая ИС/})
  for(const field of [from,to])await expect(field.locator('option[value="'+vm.id+'"]')).toHaveCount(0)
  await from.selectOption(source)
  await to.selectOption(target)
  const comment='Черновик: сохранить этот комментарий'
  const description=editor.getByRole('textbox',{name:'Комментарий',exact:true})
  await description.fill(comment)
  const save=editor.getByRole('button',{name:'Сохранить связь',exact:true})
  const response=()=>page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/relations')
  const duplicate=response()
  await save.click()
  expect((await duplicate).status()).toBe(409)
  await expect(editor).toBeVisible()
  await expect(editor.getByRole('alert')).toHaveText('Такая направленная связь ИС уже существует')
  await expect(from).toHaveValue(source)
  await expect(to).toHaveValue(target)
  await expect(description).toHaveValue(comment)
  expect(await readPair()).toEqual([existing])

  await editor.getByRole('button',{name:'Развернуть направление',exact:true}).click()
  await expect(from).toHaveValue(target)
  await expect(to).toHaveValue(source)
  await expect(description).toHaveValue(comment)
  const corrected=response()
  await save.click()
  const saved=await corrected
  expect(saved.status(),await saved.text()).toBe(201)
  const added=await saved.json() as Relation
  expect(added).toMatchObject({source_id:target,target_id:source,kind:'depends_on',description:comment})
  expect(added.id).not.toBe(existing.id)
  await expect(editor).toHaveCount(0)
  await expect(row(left,right)).toHaveCount(1)
  await expect(row(right,left)).toHaveCount(1)
  await page.reload()
  await expect(row(left,right)).toHaveCount(1)
  await expect(row(right,left)).toHaveCount(1)
  const persisted=await readPair()
  expect(persisted).toHaveLength(2)
  expect(persisted).toEqual(expect.arrayContaining([existing,added]))
})
