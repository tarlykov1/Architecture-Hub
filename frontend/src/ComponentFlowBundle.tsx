import {useEffect,useRef} from 'react'
import {FlowRegistryLink} from './FlowRegistryLink'
import {flowCountLabel} from './graphLayout'

type BundleFlow={id:string;name:string;protocol:string;port:string;data_description:string;verification:string}
export function ComponentFlowBundle({flows,source,target,canOpen,onOpen,onClose}:{
 flows:BundleFlow[];source:string;target:string;canOpen:boolean;onOpen:(id:string)=>void;onClose:()=>void
}){
 const close=useRef<HTMLButtonElement>(null)
 useEffect(()=>{close.current?.focus()},[])
 return <section className="componentFlowBundle" aria-label="Потоки выбранной стрелки"
   onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose()}}}>
  <header><div><h3>{flowCountLabel(flows.length)} на одной стрелке</h3><p>{source} → {target}</p></div>
    <button ref={close} type="button" onClick={onClose} aria-label="Закрыть список потоков">×</button></header>
  <p>Выберите конкретный технический поток. Обратное направление и другие точки подключения показаны отдельно.</p>
  <ul>{flows.map(flow=><li key={flow.id}>
    <strong>{flow.name||'Поток '+flow.id}</strong>
    <small>{[flow.protocol,flow.port].filter(Boolean).join(': ')||'Протокол/порт не заданы'} · {flow.verification||'Достоверность не указана'}</small>
    {flow.data_description&&<small>{flow.data_description}</small>}
    <code>{flow.id}</code>
    {canOpen&&<FlowRegistryLink id={flow.id} onOpen={onOpen} label={'Открыть поток '+(flow.name||flow.id)+' · '+flow.id}>Открыть карточку потока</FlowRegistryLink>}
  </li>)}</ul>
 </section>
}
