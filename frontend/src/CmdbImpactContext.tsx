import {useState} from 'react'

type Scope='available'|'restricted'
export type ImpactContext={
  root_id:string;depth:number;direction:'downstream'|'upstream';scope:Record<string,Scope>
  flows:Array<{id:string;name:string;source_id:string;target_id:string;protocol:string|null;port:string|null;security:string|null;verification:string}>
  data_uses:Array<{id:string;flow_id:string;attribute_id:string;code:string;name:string;sensitivity:string;data_type:string;process_id:string|null;consumer_system_id:string|null;verification:string}>
  processes:Array<{id:string;name:string;evidence:Array<{kind:string;ref:string;flow_id?:string;name?:string;matched?:string[]}>}>
  services:Array<{id:string;name:string;criticality:string|null;source:string}>
  interfaces:Array<{id:string;component_id:string;name:string;segments:Array<{id:string;name:string;kind:string;slot:string;verification:string}>}>
  declared_hops:Array<{id:string;flow_id:string;position:number;object_id:string;object_kind:string;name:string;kind:string;verification:string;object_verification:string}>
  gaps:Array<{code:string;ref:string}>
  disclaimer:string
}
const labels:Record<string,string>={
  registered_high_criticality:'Высокая или критическая важность в реестре',
  criticality_unknown:'Критичность не указана',dependency_unverified:'Связь требует проверки',
  attribute_missing:'Не найдено определение атрибута',attribute_mapping_unverified:'Привязка атрибута требует проверки',
  flow_missing:'Нет записи потока',flow_protocol_unknown:'Протокол потока не указан',flow_protection_unknown:'Защита потока не указана',visible_attribute_mapping_missing:'В доступном контексте не описаны атрибуты',
  interface_not_registered:'Интерфейс не зарегистрирован',declared_hop_missing:'Не найден объект заявленного маршрута',
  declared_hop_unverified:'Заявленный участок маршрута требует проверки',network_path_not_registered:'Маршрут не зарегистрирован'
}
const verification:Record<string,string>={verified:'Подтверждена в реестре',assumed:'Предположение',draft:'Черновик',unverified:'Не подтверждена'}
const sensitivity:Record<string,string>={unclassified:'Не классифицировано',internal:'Внутренние',personal:'Персональные',restricted:'Ограниченные'}
const criticality:Record<string,string>={critical:'Критическая',high:'Высокая',medium:'Средняя',low:'Низкая',unknown:'Не указана'}
const evidenceNames:Record<string,string>={dependency_path:'Путь зависимостей CMDB',flow_context:'Контекст атрибута потока',process_step:'Шаг процесса'}
const status=(value:string)=>verification[value]||'Не указано'
function Ref({value}:{value:string}){return <code className="impactContextRef">{value}</code>}
function Restricted(){return <p>Нет прав на чтение соответствующего реестра.</p>}
function Empty(){return <p>Записи не найдены в доступном контексте.</p>}
export function CmdbImpactContext({value}:{value:ImpactContext}){
 const [expanded,setExpanded]=useState(false)
 const can=(layer:string)=>value.scope[layer]==='available'
 const mapped=new Map<string,ImpactContext['data_uses']>()
 for(const row of value.data_uses){const rows=mapped.get(row.flow_id)||[];rows.push(row);mapped.set(row.flow_id,rows)}
 function download(){
   const blob=new Blob([JSON.stringify(value,null,2)],{type:'application/json;charset=utf-8'})
   const url=URL.createObjectURL(blob),link=document.createElement('a')
   link.href=url;link.download='CMDB_impact_'+value.root_id.replace(/[^a-zA-Z0-9_-]/g,'_')+'_'+value.direction+'_'+value.depth+'.json'
   document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
 }
 return <details className="impactContextPanel" onToggle={event=>setExpanded(event.currentTarget.open)}>
   <summary>Контекст влияния и пробелы в данных</summary>
   {expanded&&<div role="region" aria-label="Контекст влияния" className="impactContextBody">
     <p>{value.disclaimer}</p>
     <button type="button" onClick={download}>Скачать контекст (JSON)</button>
     <h4>Бизнес-процессы и шаги</h4>
     {!can('business')?<Restricted/>:value.processes.length?<ul>{value.processes.map(process=><li key={process.id}><strong>{process.name}</strong><Ref value={process.id}/><ul>{process.evidence.map((entry,i)=><li key={entry.ref+':'+i}><span>{evidenceNames[entry.kind]||entry.kind}{entry.name?' · '+entry.name:''}</span><Ref value={entry.ref}/>{entry.flow_id&&<Ref value={'flow:'+entry.flow_id}/>}
       {entry.matched?.map(ref=><Ref key={ref} value={ref}/>)}</li>)}</ul></li>)}</ul>:<Empty/>}
     <h4>Затронутые сервисы по путям CMDB</h4>
     {!can('infrastructure')?<Restricted/>:value.services.length?<ul>{value.services.map(service=><li key={service.id}><strong>{service.name}</strong><Ref value={service.id}/><small>Критичность: {criticality[service.criticality||'unknown']||service.criticality} · источник {service.source}</small></li>)}</ul>:<Empty/>}
     <h4>Потоки и атрибуты</h4>
     {!can('flows')?<Restricted/>:value.flows.length?<ul>{value.flows.map(flow=><li key={flow.id}><strong>{flow.name}</strong><Ref value={'flow:'+flow.id}/><small>{flow.protocol||'Протокол не указан'} {flow.port||''} · {status(flow.verification)}</small>
       <small>Защита: {flow.security&&flow.security!=='unknown'?flow.security:'не указана'}</small><Ref value={flow.source_id+' → '+flow.target_id}/>
       {(mapped.get(flow.id)||[]).length?<ul>{(mapped.get(flow.id)||[]).map(row=><li key={row.id}><strong>{row.name}</strong><small>{row.code} · {sensitivity[row.sensitivity]||row.sensitivity} · {status(row.verification)}</small><Ref value={'attribute:'+row.attribute_id+' / use:'+row.id}/>
         {row.process_id&&<Ref value={'process:'+row.process_id}/>}
         {row.consumer_system_id&&<Ref value={'consumer:'+row.consumer_system_id}/>}</li>)}</ul>:<Empty/>}
     </li>)}</ul>:<Empty/>}
     <h4>Интерфейсы и сегменты</h4>
     {!can('networks')||!can('infrastructure')?<Restricted/>:value.interfaces.length?<ul>{value.interfaces.map(nic=><li key={nic.id}><strong>{nic.name}</strong><Ref value={'nic:'+nic.id}/><Ref value={'component:'+nic.component_id}/>
       {nic.segments.length?<ul>{nic.segments.map(segment=><li key={segment.slot+segment.id}><span>{segment.slot.toUpperCase()} · {segment.name}</span><Ref value={segment.id}/><small>{status(segment.verification)}</small></li>)}</ul>:<Empty/>}</li>)}</ul>:<Empty/>}
     <h4>Заявленные участки маршрутов</h4>
     {!can('networks')||!can('flows')?<Restricted/>:value.declared_hops.length?<ul>{value.declared_hops.map(hop=><li key={hop.id}><strong>{hop.position+1}. {hop.name}</strong><small>Участок: {status(hop.verification)} · объект: {status(hop.object_verification)}</small><Ref value={'flow:'+hop.flow_id}/><Ref value={hop.object_kind+':'+hop.object_id}/><Ref value={'hop:'+hop.id}/></li>)}</ul>:<Empty/>}
     <h4>Что требует проверки</h4>
     {value.gaps.length?<ul>{value.gaps.map((gap,i)=><li key={gap.code+gap.ref+i}><span>{labels[gap.code]||gap.code}</span><Ref value={gap.ref}/></li>)}</ul>:<Empty/>}
     <small>Это основания для проверки, а не рассчитанный риск отказа.</small>
   </div>}
 </details>
}
