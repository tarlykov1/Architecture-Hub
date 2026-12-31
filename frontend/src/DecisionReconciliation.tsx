import {declaredPathText} from './declaredPath'
import {useState} from 'react'
import {changeFieldLabels,changeKindLabels,type ExistingKind} from './DecisionExistingChanges'

type Result='matches'|'unchanged'|'differs'|'missing'|'absent'|'present'|'missing_link'|'ambiguous_link'|'unmapped'|'unresolved_endpoint'
type Row={
  kind:ExistingKind
  id:string
  name:string
  action:'update'|'remove'|'create'
  result:Result
  actual_id?:string|null
  fields:Array<{key:string;before:string|null;planned:string;actual:string|null}>
}
type Mapping={kind:'vm'|'flow'|'new_system'|'new_segment'|'new_nic';proposal_id:string;actual_id:string}
type Item={id:string;name:string;system_id:string;kind:string}
type Link={id:string;name:string;source_id:string;target_id:string}
type RegistryObject={id:string;name:string;kind:string}
type RegistryNIC={id:string;name:string;item_id:string}
type Receipt={audit_id:string;confirmed_at:string;confirmed_by:string}
type Implementation={can_confirm:boolean;matches_now:boolean;receipt:Receipt|null}
type Reconciliation={revision:number;checks:Row[];new_checks?:Row[];implementation?:Implementation}
type Request=<T>(path:string,init?:RequestInit)=>Promise<T>
const outcomes:Record<Result,string>={
  matches:'Совпадает с планом',
  unchanged:'Осталось как до изменений',
  differs:'Отличается от плана',
  missing:'Объекта нет в допустимой области реестра',
  absent:'Объекта нет в реестре, как в плане',
  present:'Объект всё ещё есть в реестре',
  missing_link:'Связи нет в реестре',
  ambiguous_link:'В реестре несколько связей для этой пары',
  unmapped:'Соответствие не выбрано',
  unresolved_endpoint:'Не сопоставлено размещение или конечная точка',
}
const value=(v:string|null)=>v===null?'Нет объекта':v||'Пусто'
const mappingKey=(row:Row)=>row.kind+':'+row.id
const extraLabels:Record<string,string>={system_id:'Информационная система (ID)',parent_id:'Размещение (ID)'}

export function DecisionReconciliation({id,revision,request,systemId,items,flows}:{id:string;revision:number;request:Request;systemId:string;items:Item[];flows:Link[]}){
  const [report,setReport]=useState<Reconciliation|null>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [confirming,setConfirming]=useState(false)
  const [recording,setRecording]=useState(false)
  const [mappings,setMappings]=useState<Mapping[]>([])
  const [reviewed,setReviewed]=useState(false)
  const [registryItems,setRegistryItems]=useState(items)
  const [registryFlows,setRegistryFlows]=useState(flows)
  const [registrySystems,setRegistrySystems]=useState<RegistryObject[]>([])
  const [registrySegments,setRegistrySegments]=useState<RegistryObject[]>([])
  const [registryNics,setRegistryNics]=useState<RegistryNIC[]>([])
  const [candidateWarning,setCandidateWarning]=useState('')
  const base='/api/technical-decisions/'+id
  const mappedSystemIds=new Set([systemId,...mappings.filter(m=>m.kind==='new_system').map(m=>m.actual_id)])
  const localItems=registryItems.filter(item=>mappedSystemIds.has(item.system_id))
  const localIds=new Set(localItems.map(item=>item.id))
  const localFlows=registryFlows.filter(flow=>localIds.has(flow.source_id)||localIds.has(flow.target_id))
  const nameOf=(key:string)=>registryItems.find(item=>item.id===key)?.name||key
  function selectMapping(row:Row,actualId:string){
    setMappings(previous=>[
      ...previous.filter(m=>m.kind+':'+m.proposal_id!==mappingKey(row)),
      ...(actualId?[{kind:row.kind as Mapping['kind'],proposal_id:row.id,actual_id:actualId}]:[]),
    ])
    setReviewed(false);setConfirming(false);setError('')
  }
  async function check(){
    setBusy(true);setError('');setCandidateWarning('');setReviewed(false);setConfirming(false)
    try{
      const data=await request<Reconciliation>(base+'/reconciliation',mappings.length&&!report?.implementation?.receipt
        ?{method:'POST',body:JSON.stringify({expected_revision:revision,mappings}),cache:'no-store'}
        :{cache:'no-store'})
      if(data.revision!==revision){setReport(null);setError('Версия решения изменилась. Откройте карточку заново.');return}
      if(data.implementation&&!data.implementation.receipt&&data.new_checks?.length){
        // A deployment may have been entered elsewhere after this workspace
        // was opened. Refresh the actual options rather than matching by name.
        const hasFlows=data.new_checks.some(row=>row.kind==='flow')
        const hasNics=data.new_checks.some(row=>row.kind==='new_nic')
        const hasVM=hasNics||hasFlows||data.new_checks.some(row=>row.kind==='vm')
        const hasSystems=data.new_checks.some(row=>row.kind==='new_system')
        const hasSegments=data.new_checks.some(row=>row.kind==='new_segment')
        const [freshItems,freshFlows,freshSystems,freshSegments,freshNics]=await Promise.allSettled([
          hasVM?request<Item[]>('/api/infra',{cache:'no-store'}):Promise.resolve([]),
          hasFlows?request<Link[]>('/api/flows',{cache:'no-store'}):Promise.resolve([]),
          hasSystems?request<RegistryObject[]>('/api/objects',{cache:'no-store'}):Promise.resolve([]),
          hasSegments?request<RegistryObject[]>('/api/networks',{cache:'no-store'}):Promise.resolve([]),
          hasNics?request<RegistryNIC[]>('/api/network-interfaces',{cache:'no-store'}):Promise.resolve([]),
        ])
        if(freshItems.status==='fulfilled'&&Array.isArray(freshItems.value))setRegistryItems(freshItems.value)
        if(freshFlows.status==='fulfilled'&&Array.isArray(freshFlows.value))setRegistryFlows(freshFlows.value)
        if(freshSystems.status==='fulfilled'&&Array.isArray(freshSystems.value))setRegistrySystems(freshSystems.value.filter(item=>item.kind==='system'&&item.id!==systemId))
        if(freshSegments.status==='fulfilled'&&Array.isArray(freshSegments.value))setRegistrySegments(freshSegments.value)
        if(freshNics.status==='fulfilled'&&Array.isArray(freshNics.value))setRegistryNics(freshNics.value)
        if([freshItems,freshFlows,freshSystems,freshSegments,freshNics].some(result=>result.status==='rejected'))setCandidateWarning('Не удалось обновить список объектов. Доступны ранее загруженные ID; сверка выполняется по серверным данным.')
      }
      setReport(data)
      setMappings((data.new_checks||[]).filter(row=>!!row.actual_id).map(row=>({
        kind:row.kind as Mapping['kind'],proposal_id:row.id,actual_id:row.actual_id!,
      })))
      setReviewed(true)
    }catch{
      if(!report?.new_checks?.length)setReport(null)
      setError('Не удалось сверить данные. Проверьте соответствие и попробуйте ещё раз.')
    }
    finally{setBusy(false)}
  }
  async function recordConfirmation(){
    if(!reviewed||!report?.implementation?.can_confirm||recording)return
    setRecording(true);setError('')
    try{
      const receipt=await request<Receipt>(base+'/implementation-confirmation',{
        method:'POST',body:JSON.stringify({expected_revision:revision,...(mappings.length?{mappings}:{})}),
      })
      setReport(previous=>previous?.implementation?{
        ...previous,implementation:{...previous.implementation,can_confirm:false,receipt},
      }:previous)
    }catch{
      setReviewed(false)
      if(!report?.new_checks?.length)setReport(null)
      setError('Не удалось подтвердить внедрение. Сверьте данные ещё раз.')
    }finally{
      setRecording(false);setConfirming(false)
    }
  }
  const renderFields=(row:Row)=><table>
    <thead><tr><th>Поле</th><th>Было</th><th>План</th><th>Сейчас в реестре</th></tr></thead>
    <tbody>{row.fields.map(field=><tr key={field.key}>
      <th scope="row">{extraLabels[field.key]||changeFieldLabels[field.key]||field.key}</th>
      <td>{row.action==='create'?(row.kind==='new_business_link'?'Связи не было':'Не применимо'):(field.key==='hops'?declaredPathText(field.before):value(field.before))}</td><td>{(field.key==='hops'?declaredPathText(field.planned):value(field.planned))}</td><td>{!reviewed?'Сверьте заново':row.result==='ambiguous_link'?'Неоднозначно':row.result==='missing_link'?'Нет связи':(field.key==='hops'?declaredPathText(field.actual):value(field.actual))}</td>
    </tr>)}</tbody>
  </table>
  return <section className="decisionExistingChanges decisionReconciliation" aria-label="Сверка с реестром">
    <div className="workspaceActionBar">
      <h4>Сверка с реестром</h4>
      <button type="button" disabled={busy||recording} onClick={()=>void check()}>{report?'Обновить сверку':'Сверить с реестром'}</button>
    </div>
    <p>Проверяются запланированные поля существующих объектов, связи ИС с бизнес-процессами и проектируемые объекты по явно выбранным ID. Совпадение с реестром не доказывает дату создания объекта. Реестр не меняется.</p>
    {busy&&<p role="status">Сверяю с реестром…</p>}
    {error&&<p role="alert">{error}</p>}
    {candidateWarning&&<p role="status">{candidateWarning}</p>}
    {report&&!report.checks.length&&!report.new_checks?.length&&<p role="status">Нет доступных изменений для сверки.</p>}
    {report?.checks.map(row=><article key={row.kind+':'+row.id} className="decisionExistingCard">
      <header><span>{changeKindLabels[row.kind]} · {row.action==='create'?'Планируется создание':row.action==='remove'?'Планируется удаление':'Планируется изменение'}</span><strong>{row.name}</strong></header>
      <p>{reviewed?outcomes[row.result]:'Требуется повторная сверка'}</p>
      {!!row.fields.length&&renderFields(row)}
    </article>)}
    {!!report?.new_checks?.length&&<section aria-label="Сопоставление новых объектов">
      <h5>Новые объекты и потоки</h5>
      <p>Выберите фактически внесённый объект по названию и ID. Затем обновите сверку: проверяются тип, размещение, направление потока и поля плана. Для перенаправления действующего потока сначала сопоставьте проектные конечные точки, для изменения NIC — проектные сегменты.</p>
      {report.new_checks.map(row=>{
        const current=mappings.find(m=>m.kind+':'+m.proposal_id===mappingKey(row))?.actual_id||''
        const taken=new Set(mappings.filter(m=>m.kind===row.kind&&m.proposal_id!==row.id).map(m=>m.actual_id))
        const owner=row.fields.find(field=>field.key==='system_id')?.planned||systemId
        const nicOwner=row.fields.find(field=>field.key==='item_id')?.planned||''
        const mappedNicOwner=mappings.find(m=>m.kind==='vm'&&m.proposal_id===nicOwner)?.actual_id||nicOwner
        const choices=row.kind==='new_nic'?registryNics.filter(nic=>localIds.has(nic.item_id)&&nic.item_id===mappedNicOwner&&!report.checks.some(c=>c.kind==='nic'&&c.id===nic.id)):row.kind==='new_system'?registrySystems:row.kind==='new_segment'?registrySegments:row.kind==='vm'?localItems.filter(item=>item.system_id===owner):localFlows
        return <article className="decisionExistingCard" key={'new:'+mappingKey(row)}>
          <header><span>{row.kind==='vm'?'Компонент':row.kind==='flow'?'Поток':changeKindLabels[row.kind]} · новый</span><strong>{row.name}</strong></header>
          {report.implementation&&!report.implementation.receipt?<label>Объект реестра
            <select aria-label={'Соответствие '+row.name} value={current} disabled={busy||recording}
              onChange={event=>selectMapping(row,event.target.value)}>
              <option value="">Не выбрано</option>
              {current&&!choices.some(item=>item.id===current)&&<option value={current}>{current} · нет в доступном списке</option>}
              {choices.map(item=><option key={item.id} value={item.id} disabled={taken.has(item.id)}>{item.name} · {'kind' in item?item.kind:'item_id' in item?nameOf(item.item_id):nameOf(item.source_id)+' → '+nameOf(item.target_id)} · {item.id}</option>)}
            </select>
          </label>:row.actual_id?<p>Канонический ID: {row.actual_id}</p>:null}
          <p>{reviewed?outcomes[row.result]:'Требуется повторная сверка'}</p>
          {!!row.fields.length&&renderFields(row)}
        </article>
      })}
    </section>}
    {report?.implementation&&<section aria-label="Подтверждение внедрения">
      <h5>Подтверждение внедрения</h5>
      {report.implementation.receipt
        ? <p role="status">Подтвердил: {report.implementation.receipt.confirmed_by}. <time dateTime={report.implementation.receipt.confirmed_at}>
            {new Date(report.implementation.receipt.confirmed_at).toLocaleString('ru-RU')}</time>.
            {!report.implementation.matches_now&&' Текущая сверка больше не совпадает с планом.'}
          </p>
        : report.implementation.can_confirm&&reviewed
          ? confirming
            ? <div>
                <p>Система повторно сверит весь план и запишет подтверждение и выбранные ID в историю. Реестр не изменится.</p>
                <div className="workspaceActionBar">
                  <button type="button" disabled={recording||busy} onClick={()=>void recordConfirmation()}>Записать подтверждение</button>
                  <button type="button" disabled={recording} onClick={()=>setConfirming(false)}>Отмена</button>
                </div>
              </div>
            : <button type="button" disabled={busy} onClick={()=>setConfirming(true)}>Подтвердить внедрение</button>
          : <p>Подтверждение доступно, когда все изменения сверены и совпадают с реестром.</p>}
    </section>}
  </section>
}
