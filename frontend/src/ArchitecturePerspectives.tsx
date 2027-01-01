import {SystemSecuritySummary,readSystemSecurity,pdnLevelLabel} from './SystemSecurity'

export const perspectives=[
  ['overview','Общие сведения'],['business','Бизнес'],['application','Приложения'],
  ['data','Данные'],['network','Сеть'],['security','ИБ'],['services','Сервисы'],
] as const
export type Perspective=typeof perspectives[number][0]
export type PerspectiveAccess=Record<Perspective,boolean>
export type FactAvailability='loading'|'ready'|'unavailable'
export type FactCollection='base'|'components'|'flows'|'networks'|'business'
export type FactCollections=Record<FactCollection,FactAvailability>
export const loadingFactCollections:FactCollections={base:'loading',components:'loading',flows:'loading',networks:'loading',business:'loading'}
const dependencies:Record<Perspective,FactCollection[]>={
  overview:[],business:['base','business'],application:['base','components'],
  data:['base','components','flows'],network:['base','components','networks'],
  security:['base'],services:['base','components'],
}
export function perspectiveAvailability(view:Perspective,collections:FactCollections):FactAvailability{
  const statuses=dependencies[view].map(key=>collections[key])
  return statuses.includes('unavailable')?'unavailable':statuses.includes('loading')?'loading':'ready'
}

type System={id:string;kind:string;name:string;attributes?:Record<string,unknown>}
type Component={id:string;system_id:string;kind:string;name:string;parent_id?:string|null}
type Flow={id:string;source_id:string;target_id:string;name:string;verification?:string}
type Process={id:string;name:string}
type Link={process_id:string;system_id:string;role?:string}
type Network={id:string;name:string;kind:string}
type Interface={item_id:string;zone_id:string|null;vlan_id:string|null;vrf_id:string|null}
type Input={systems:System[];components:Component[];flows:Flow[];processes:Process[];links:Link[];networks:Network[];interfaces:Interface[]}
type Facts={system:System;components:Component[];flows:Flow[];processes:{process:Process;role?:string}[];interfaces:Interface[];networks:{id:string;kind:string;name?:string}[]}
export type PerspectiveFacts=ReturnType<typeof collectPerspectiveFacts>

// All projections are joins over exact registry IDs. Neither membership in a
// business area nor proximity on the canvas is a network or service relation.
export function collectPerspectiveFacts(input:Input){
  const facts=new Map<string,Facts>(input.systems.filter(s=>s.kind==='system').map(system=>[system.id,{system,components:[],flows:[],processes:[],interfaces:[],networks:[]}]))
  const owner=new Map<string,string>()
  const processes=new Map(input.processes.map(p=>[p.id,p]))
  const networks=new Map(input.networks.map(n=>[n.id,n]))
  const seenNetwork=new Map<string,Set<string>>()
  for(const item of input.components){owner.set(item.id,item.system_id);facts.get(item.system_id)?.components.push(item)}
  for(const flow of input.flows){
    for(const id of new Set([owner.get(flow.source_id),owner.get(flow.target_id)]))
      if(id)facts.get(id)?.flows.push(flow)
  }
  for(const link of input.links){
    const process=processes.get(link.process_id)
    if(process)facts.get(link.system_id)?.processes.push({process,role:link.role})
  }
  for(const nic of input.interfaces){
    const id=owner.get(nic.item_id), row=id?facts.get(id):undefined
    if(!row||!id)continue
    row.interfaces.push(nic)
    const seen=seenNetwork.get(id)||new Set<string>();seenNetwork.set(id,seen)
    for(const [kind,key] of [['zone',nic.zone_id],['vlan',nic.vlan_id],['vrf',nic.vrf_id]] as const){
      if(!key||seen.has(kind+':'+key))continue
      seen.add(kind+':'+key)
      const actual=networks.get(key)
      row.networks.push({id:key,kind,name:actual?.kind===kind?actual.name:undefined})
    }
  }
  return facts
}
export function PerspectiveSelect({value,access,onChange,disabled=false}:{value:Perspective;access:PerspectiveAccess;onChange:(value:Perspective)=>void;disabled?:boolean}){
  return <label className="architecturePerspectiveSelect">Ракурс фактов <select aria-label="Архитектурный ракурс" value={access[value]?value:'overview'} disabled={disabled} onChange={event=>onChange(event.target.value as Perspective)}>
    {perspectives.filter(([id])=>access[id]).map(([id,label])=><option key={id} value={id}>{label}</option>)}
  </select></label>
}
export function perspectiveCaption(row:Facts|undefined,view:Perspective,availability:FactAvailability){
  if(!row)return 'Тип требует проверки'
  if(availability==='unavailable')return 'Факты недоступны'
  if(availability==='loading')return 'Загрузка фактов…'
  if(view==='security'){
    const p=readSystemSecurity(row.system.attributes)
    return 'ПДн: '+(p.personal_data==='yes'?'да · '+pdnLevelLabel(p.pdn_level):p.personal_data==='no'?'нет':'не выяснено')
  }
  if(view==='business')return 'БП в реестре: '+new Set(row.processes.map(p=>p.process.id)).size
  if(view==='application')return 'Компонентов: '+row.components.length+' · ВМ: '+row.components.filter(c=>c.kind==='vm').length
  if(view==='data')return 'Потоков в реестре: '+row.flows.length
  if(view==='network')return 'NIC: '+row.interfaces.length+' · привязок: '+row.networks.length
  if(view==='services')return 'Компонентов-сервисов: '+row.components.filter(c=>c.kind==='service').length
  return ''
}

const kindLabel:Record<string,string>={zone:'Зона',vlan:'VLAN',vrf:'VRF'}
const verificationLabel:Record<string,string>={draft:'Черновик',assumed:'Предположение',verified:'Подтверждено'}
export function PerspectivePanel({row,view,access,availability,onRetry,onChange,onOpenProcess,onOpenComponent,onOpenFlow,onOpenData,onOpenNetwork}:{row:Facts|undefined;view:Perspective;access:PerspectiveAccess;availability:FactAvailability;onRetry:()=>void;onChange:(value:Perspective)=>void;onOpenProcess:(id:string)=>void;onOpenComponent:(id:string)=>void;onOpenFlow:(id:string)=>void;onOpenData:()=>void;onOpenNetwork:(id:string)=>void}){
  const safeView=access[view]?view:'overview'
  if(!row)return <p role="status">Каноническая ИС не найдена.</p>
  const items=safeView==='services'?row.components.filter(c=>c.kind==='service'):row.components
  return <section className="architecturePerspectivePanel" aria-label="Ракурсы одной ИС" data-system-id={row.system.id}>
    <PerspectiveSelect value={safeView} access={access} onChange={onChange}/>
    <p className="hint">Одна ИС, факты из действующего реестра. Ракурс не меняет связи, координаты и свойства.</p>
    {availability==='unavailable'?<><p role="status">Не удалось загрузить факты выбранного ракурса.</p><button type="button" onClick={onRetry}>Повторить загрузку фактов</button></>:availability==='loading'?<p role="status">Загрузка доступных фактов…</p>:<>
      {safeView==='overview'&&<p>Выберите ракурс для просмотра связанных фактов по ID этой ИС.</p>}
      {safeView==='business'&&<><h3>Участие в бизнес-процессах</h3>
        {row.processes.map(({process,role})=><button type="button" className="perspectiveFact" key={process.id+':'+role} data-fact-id={process.id} onClick={()=>onOpenProcess(process.id)}><strong>{process.name}</strong><small>Роль: {role||'не указана'}</small></button>)}
        {!row.processes.length&&<p>Связи с БП не зарегистрированы в доступных данных.</p>}</>}
      {(safeView==='application'||safeView==='services')&&<><h3>{safeView==='services'?'Зарегистрированные компоненты-сервисы':'Состав ИС'}</h3>
        {safeView==='services'&&<p className="hint">Технический компонент вида service не равен бизнес- или ИТ-услуге. Канонический каталог ИТ-услуг здесь не представлен.</p>}
        {items.map(item=><button type="button" className="perspectiveFact" key={item.id} data-fact-id={item.id} onClick={()=>onOpenComponent(item.id)}><strong>{item.name}</strong><small>{item.kind}</small></button>)}
        {!items.length&&<p>Подходящие компоненты не зарегистрированы в доступных данных.</p>}</>}
      {safeView==='data'&&<><h3>Потоки с участием компонентов ИС</h3>
        <button type="button" onClick={onOpenData}>Карта потоков и атрибутов</button>
        {row.flows.map(flow=><button type="button" className="perspectiveFact" key={flow.id} data-fact-id={flow.id} onClick={()=>onOpenFlow(flow.id)}><strong>{flow.name}</strong><small>Сведения: {verificationLabel[flow.verification||'']||'не определено'}</small></button>)}
        {!row.flows.length&&<p>Потоки не зарегистрированы в доступных данных.</p>}</>}
      {safeView==='network'&&<><h3>Сетевые привязки интерфейсов</h3><p className="hint">Интерфейсов: {row.interfaces.length}. Это сохранённые привязки, не измеренный маршрут.</p>
        {row.networks.map(network=><button type="button" className="perspectiveFact" key={network.kind+':'+network.id} data-fact-id={network.id} disabled={!network.name} onClick={()=>onOpenNetwork(network.id)}><strong>{network.name||'Сегмент отсутствует или тип не совпадает'}</strong><small>{kindLabel[network.kind]||network.kind}</small></button>)}
        {!row.networks.length&&<p>Привязки не зарегистрированы в доступных данных.</p>}</>}
      {safeView==='security'&&<SystemSecuritySummary profile={readSystemSecurity(row.system.attributes)}/>}
    </>}
  </section>
}
