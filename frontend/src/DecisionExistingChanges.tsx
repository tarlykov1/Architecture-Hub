import {useEffect,useMemo,useState} from 'react'
import './decisionExistingChanges.css'
import {DecisionPathEditor} from './DecisionPathEditor'
import {DecisionNetworkDiff} from './DecisionNetworkDiff'
import {DecisionArchitectureDiff} from './DecisionArchitectureDiff'
import {declaredPathText,type DecisionFlowPath,type PathOption} from './declaredPath'

export type ExistingKind='system'|'vm'|'flow'|'segment'|'business_link'|'new_business_link'|'new_system'|'new_segment'|'new_nic'|'nic'|'flow_path'
export type DecisionBusinessProcess={id:string;name:string}
export type DecisionBusinessLink={id:string;name:string;role:string}
export type DecisionNIC={id:string;name:string;item_id:string;ip_address:string;zone_id:string;vlan_id:string;vrf_id:string}
export type DecisionSegment={id:string;name:string;kind:'zone'|'vlan'|'vrf';description:string;can_rename?:boolean;can_remove?:boolean}
type System={id:string;name:string;description?:string}
export type ProjectNetworkGeometry={x:number;y:number;width:number;height:number}
export type ExistingChange={
  id:string
  kind:ExistingKind
  action:'update'|'remove'|'create'
  fields:Record<string,string>
  before:Record<string,string>
  after:Record<string,string>|null
  impacts?:string[]
  geometry?:ProjectNetworkGeometry|null
}
export type ExistingInput=Pick<ExistingChange,'id'|'kind'|'action'|'fields'|'geometry'>
export function existingInput(c:ExistingInput):ExistingInput{
  return {id:c.id,kind:c.kind,action:c.action,fields:c.fields,...(c.kind==='new_segment'?{geometry:c.geometry??null}:{})}
}

type Vm={id:string;name:string;kind:string;system_id:string;description?:string;details?:Record<string,unknown>}
type Flow={id:string;name:string;source_id:string;target_id:string;protocol:string;port:string;data_description?:string;security?:string;schedule?:string;verification?:string}

const labels:Record<string,string>={
  name:'Название',kind:'Тип',description:'Описание',environment:'Среда',
  source_id:'Источник',target_id:'Получатель',protocol:'Протокол',
  port:'Порт',data_description:'Состав данных',security:'Защита',
  schedule:'Периодичность',verification:'Достоверность',role:'Роль ИС в процессе',
  hops:'Заявленный сетевой путь',source_system_id:'ИС источника',target_system_id:'ИС получателя',
  item_id:'Компонент',ip_address:'IP-адрес / префикс',zone_id:'Зона',vlan_id:'VLAN',vrf_id:'VRF',
}
const SEGMENT_TYPES={zone:'Зона',vlan:'VLAN',vrf:'VRF'}
const SEGMENT_KEYS=['description']
const BUSINESS_KEYS=['role']
const SYSTEM_KEYS=['name','description']
const NEW_SEGMENT_KEYS=['name','kind','description']
const NEW_NIC_KEYS=['name','item_id','ip_address','zone_id','vlan_id','vrf_id']
const NIC_KEYS=NEW_NIC_KEYS.filter(key=>key!=='item_id')
const isNewArchitecture=(kind:ExistingKind)=>kind==='new_system'||kind==='new_segment'||kind==='new_nic'
const kindLabels:Record<ExistingKind,string>={system:'ИС',vm:'ВМ',flow:'Поток',segment:'Сетевой сегмент',business_link:'Связь ИС с БП',new_business_link:'Связь ИС с БП',new_system:'Проектируемая ИС',new_segment:'Проектируемый сегмент',new_nic:'Проектируемый сетевой интерфейс',nic:'Сетевой интерфейс',flow_path:'Заявленный сетевой путь'}
const VM_KEYS=['name','kind','description','environment']
const FLOW_KEYS=['name','source_id','target_id','protocol','port','data_description','security','schedule','verification']

export {labels as changeFieldLabels,kindLabels as changeKindLabels}

export function existingDiff(change:ExistingChange){
  const keys=change.action==='remove'?Object.keys(change.before):Object.keys(change.fields)
  if(change.kind==='flow_path')for(const key of ['source_id','target_id','source_system_id','target_system_id'])if(change.before[key]!==change.after?.[key])keys.push(key)
  return keys
    .map(key=>({
      key,label:labels[key]||key,
      before:change.before[key]||'—',after:change.after?.[key]||'—',
    }))
}
export function existingSummary(changes:ExistingChange[]){
  return {
    created:changes.filter(c=>c.action==='create').length,
    changed:changes.filter(c=>c.action==='update').length,
    removed:changes.filter(c=>c.action==='remove').length,
  }
}

export function DecisionExistingChanges({
  systemId,system,items,flows,segments,businessLinks,businessProcesses,changes,editable,busy,onSave,onFocus,onDirtyChange,
  initialTarget,scopeLimited,proposedItems=[],canPlanNics=false,nics,canPlanSegmentLifecycle=false,canPlanFlowPaths=false,flowPaths,
}:{
  systemId:string
  system?:System
  items:Vm[]
  proposedItems?:Vm[]
  canPlanNics?:boolean
  nics?:DecisionNIC[]
  canPlanSegmentLifecycle?:boolean
  canPlanFlowPaths?:boolean
  flowPaths?:DecisionFlowPath[]
  flows:Flow[]
  segments?:DecisionSegment[]
  businessLinks?:DecisionBusinessLink[]
  businessProcesses?:DecisionBusinessProcess[]
  changes:ExistingChange[]
  editable:boolean
  busy:boolean
  onSave:(changes:ExistingInput[])=>Promise<boolean>
  onDirtyChange?:(dirty:boolean)=>void
  onFocus?:(kind:'vm'|'flow'|'new_segment',id:string)=>void
  scopeLimited?:boolean
  initialTarget?:{kind:'vm'|'flow'|'new_segment';id:string}|null
}){
  const local=useMemo(()=>items.filter(i=>i.system_id===systemId),[items,systemId])
  const localIds=useMemo(()=>new Set(local.map(i=>i.id)),[local])
  const localFlows=useMemo(()=>flows.filter(f=>localIds.has(f.source_id)||localIds.has(f.target_id)),[flows,localIds])
  const [kind,setKind]=useState<ExistingKind>('vm')
  const [id,setId]=useState('')
  const [action,setAction]=useState<ExistingChange['action']>('update')
  const [values,setValues]=useState<Record<string,string>>({})
  const [error,setError]=useState('')
  const [editing,setEditing]=useState(false)
  const selectedVM=local.find(x=>x.id===id)
  const selectedFlow=localFlows.find(x=>x.id===id)
  const selectedPath=flowPaths?.find(x=>x.id===id)
  const selectedNic=nics?.find(x=>x.id===id)
  const selectedChange=changes.find(c=>c.id===id&&c.kind===kind)
  const plannedRewire=kind==='flow_path'?changes.find(c=>c.kind==='flow'&&c.id===id&&c.action==='update'&&['source_id','target_id'].some(key=>c.before[key]!==c.after?.[key])):undefined
  const selectedSystem=system?.id===systemId?system:undefined
  const selectedSegment=segments?.find(x=>x.id===id)
  const selectedBusinessLink=businessLinks?.find(x=>x.id===id)
  const candidates=kind==='system'?(selectedSystem?[selectedSystem]:[]):kind==='vm'?local:kind==='segment'?segments||[]:kind==='nic'?nics||[]:kind==='business_link'?businessLinks||[]:kind==='new_business_link'?businessProcesses||[]:kind==='flow_path'?flowPaths||[]:localFlows
  const registered=kind==='system'&&selectedSystem?.id===id?{name:selectedSystem.name,description:selectedSystem.description||''}:kind==='vm'&&selectedVM?{
    name:selectedVM.name,kind:selectedVM.kind,description:selectedVM.description||'',
    environment:String(selectedVM.details?.environment||''),
  }:kind==='flow_path'&&selectedPath?{hops:selectedPath.hops}:kind==='nic'&&selectedNic?Object.fromEntries(NIC_KEYS.map(key=>[key,selectedNic[key as keyof DecisionNIC]||''])):kind==='business_link'&&selectedBusinessLink?{role:selectedBusinessLink.role}:kind==='segment'&&selectedSegment?{name:selectedSegment.name,description:selectedSegment.description}:kind==='flow'&&selectedFlow?{
    name:selectedFlow.name,source_id:selectedFlow.source_id,target_id:selectedFlow.target_id,
    protocol:selectedFlow.protocol||'',port:selectedFlow.port||'',
    data_description:selectedFlow.data_description||'',security:selectedFlow.security||'',
    schedule:selectedFlow.schedule||'',verification:selectedFlow.verification||'draft',
  }:{}
  const keys=kind==='flow_path'?['hops']:kind==='new_nic'?NEW_NIC_KEYS:kind==='nic'?NIC_KEYS:kind==='new_segment'?NEW_SEGMENT_KEYS:(kind==='system'||kind==='new_system')?SYSTEM_KEYS:kind==='vm'?VM_KEYS:kind==='segment'?(selectedSegment?.can_rename?['name',...SEGMENT_KEYS]:SEGMENT_KEYS):(kind==='business_link'||kind==='new_business_link')?BUSINESS_KEYS:FLOW_KEYS
  const defaultAction=(kind:ExistingKind):ExistingChange['action']=>(kind==='new_business_link'||isNewArchitecture(kind))?'create':'update'
  const expectedValues={...(kind==='new_segment'?{kind:'zone'}:{}),...registered,...(selectedChange?.after||{})}
  const unsaved=editing&&!!id&&(
    action!==(selectedChange?.action||defaultAction(kind))||
    (action!=='remove'&&keys.some(key=>
      (values[key]||'')!==(expectedValues[key as keyof typeof expectedValues]||'')
    ))
  )
  useEffect(()=>onDirtyChange?.(Boolean(unsaved)),[unsaved,onDirtyChange])
  useEffect(()=>()=>onDirtyChange?.(false),[onDirtyChange])
  const nicItems=[...local.filter(item=>!changes.some(c=>c.kind==='vm'&&c.action==='remove'&&c.id===item.id)),...proposedItems]
  const nicSegments=[...(segments||[]),...changes.filter(c=>c.kind==='new_segment').map(c=>({id:c.id,name:c.after?.name||c.id,kind:c.after?.kind as DecisionSegment['kind']}))]
  const retiredSegments=new Set(changes.filter(c=>c.kind==='segment'&&c.action==='remove').map(c=>c.id))
  const activeSegmentNics=selectedSegment?(nics||[]).flatMap(nic=>{
    const plan=changes.find(c=>c.kind==='nic'&&c.id===nic.id)
    const effective=plan?plan.after:nic
    return effective&&['zone_id','vlan_id','vrf_id'].some(key=>(effective as Record<string,string>)[key]===selectedSegment.id)?[nic.name]:[]
  }).concat(changes.filter(c=>c.kind==='new_nic'&&['zone_id','vlan_id','vrf_id'].some(key=>c.after?.[key]===selectedSegment.id)).map(c=>c.after?.name||c.id)):[]
  const restrictedLifecycle=changes.some(c=>c.kind==='segment'&&(c.action==='remove'||'name' in c.fields))&&!canPlanSegmentLifecycle
  const names=new Map([...(system?[system]:[]),...changes.filter(c=>c.kind==='new_system').map(c=>({id:c.id,name:c.after?.name||c.id})),...items,...proposedItems,...nicSegments,...(flowPaths||[]).flatMap(path=>path.options)].map(item=>[item.id,item.name]))
  const pathOptions:PathOption[]=Array.from(new Map([...(selectedPath?.options||[]),...nicSegments.map(segment=>({kind:'segment' as const,id:segment.id,name:segment.name,scope:changes.some(c=>c.kind==='new_segment'&&c.id===segment.id)?'proposed' as const:'registered' as const}))].filter(option=>!retiredSegments.has(option.id)).map(option=>[option.kind+':'+option.id,option])).values())
  const endpointNames=new Map([...(system?[system]:[]),...changes.filter(c=>c.kind==='new_system').map(c=>({id:c.id,name:c.after?.name||c.id})),...items,...proposedItems].map(item=>[item.id,item.name]))
  const systemNames=new Map([...(system?[system]:[]),...changes.filter(c=>c.kind==='new_system').map(c=>({id:c.id,name:c.after?.name||c.id}))].map(item=>[item.id,item.name]))
  const segmentNames=new Map(nicSegments.map(segment=>[segment.id,segment.name]))
  const hopNames=new Map([...(flowPaths||[]).flatMap(path=>path.options),...nicSegments.map(segment=>({kind:'segment',id:segment.id,name:segment.name}))].map(option=>[option.kind+':'+option.id,option.name]))
  const fieldName=(key:string,value:string)=>(
    key==='hops'?declaredPathText(value,names):(['source_id','target_id','source_system_id','target_system_id','item_id','zone_id','vrf_id','vlan_id'].includes(key))?names.get(value)||value:value
  )

  function choose(nextKind:ExistingKind,nextId:string){
    if(busy)return
    if(unsaved&&(nextId!==id||nextKind!==kind)&&
      !window.confirm('Есть несохранённые изменения действующего объекта. Отбросить их?'))return
    if(isNewArchitecture(nextKind)&&!nextId)nextId=crypto.randomUUID()
    setKind(nextKind);setId(nextId);setError('')
    const entry=changes.find(c=>c.kind===nextKind&&c.id===nextId)
    setAction(entry?.action||defaultAction(nextKind))
    const nic=nextKind==='nic'?nics?.find(x=>x.id===nextId):undefined
    const businessLink=nextKind==='business_link'?businessLinks?.find(x=>x.id===nextId):undefined
    const segment=nextKind==='segment'?segments?.find(x=>x.id===nextId):undefined
    const v=nextKind==='vm'?local.find(x=>x.id===nextId):localFlows.find(x=>x.id===nextId)
    if(nextKind==='system'&&selectedSystem?.id===nextId){
      setValues({name:selectedSystem.name,description:selectedSystem.description||'',...(entry?.after||{})})
    }else if(isNewArchitecture(nextKind)){
      setValues({name:'',description:'',...(nextKind==='new_segment'?{kind:'zone'}:{}),...(entry?.after||{})})
    }else if(nextKind==='new_business_link'){
      setValues({role:entry?.after?.role||''})
    }else if(nextKind==='flow_path'){
      setValues({hops:flowPaths?.find(x=>x.id===nextId)?.hops||'[]',...(entry?.after||{})})
    }else if(nic){
      setValues({...Object.fromEntries(NIC_KEYS.map(key=>[key,nic[key as keyof DecisionNIC]||''])),...(entry?.after||{})})
    }else if(businessLink){
      setValues({role:businessLink.role,...(entry?.after||{})})
    }else if(segment){
      setValues({name:segment.name,description:segment.description,...(entry?.after||{})})
    }else if(nextKind==='vm'&&v){
      const vm=v as Vm
      setValues({...{
        name:vm.name,kind:vm.kind,description:vm.description||'',
        environment:String(vm.details?.environment||''),
      },...(entry?.after||{})})
    }else if(nextKind==='flow'&&v){
      const flow=v as Flow
      setValues({...{
        name:flow.name,source_id:flow.source_id,target_id:flow.target_id,
        protocol:flow.protocol||'',port:flow.port||'',data_description:flow.data_description||'',
        security:flow.security||'',schedule:flow.schedule||'',verification:flow.verification||'draft',
      },...(entry?.after||{})})
    }else setValues({})
    setEditing(Boolean(nextId))
  }
  useEffect(()=>{
    if(initialTarget?.id)choose(initialTarget.kind,initialTarget.id)
    // Only react to externally requested targets; never reset ongoing forms
    // when a parent list refreshes from the backend.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[initialTarget?.id,initialTarget?.kind])

  async function stage(event:React.FormEvent){
    event.preventDefault()
    if(!editable||busy||!id||restrictedLifecycle)return
    if(kind==='segment'&&action==='remove'&&activeSegmentNics.length){setError('Сначала запланируйте удаление или переназначение всех связанных интерфейсов.');return}
    const fields:Record<string,string>={}
    for(const key of keys){
      if(isNewArchitecture(kind)||(values[key]||'')!==(registered[key as keyof typeof registered]||'')){
        fields[key]=values[key]||''
      }
    }
    if(kind==='new_business_link'&&!values.role?.trim()){
      setError('Укажите роль ИС в процессе.')
      return
    }
    if(isNewArchitecture(kind)&&!values.name?.trim()){setError('Укажите название проектируемого объекта.');return}
    if(kind==='new_nic'&&(!values.item_id||!['zone_id','vrf_id','vlan_id'].some(key=>values[key]))){setError('Выберите компонент и хотя бы один сетевой сегмент.');return}
    if(kind==='segment'&&action==='update'&&selectedSegment?.can_rename&&!values.name?.trim()){setError('Укажите название сегмента.');return}
    if(kind==='nic'&&action==='update'&&!values.name?.trim()){setError('Укажите имя сетевого интерфейса.');return}
    if(kind==='flow_path'&&plannedRewire)fields.hops=values.hops||'[]'
    if(action==='update'&&!Object.keys(fields).length){
      setError('Изменений нет. Укажите отличающееся значение.')
      return
    }
    setError('')
    const next:ExistingInput={
      id,kind,action,fields:action==='remove'?{}:fields,...(kind==='new_segment'?{geometry:selectedChange?.geometry??null}:{}),
    }
    const accepted=await onSave([...changes.filter(c=>c.id!==id||c.kind!==kind).map(existingInput),next])
    if(accepted)setEditing(false)
  }
  const count=existingSummary(changes)
  return <section className="decisionExistingChanges" aria-label="Изменения действующей архитектуры">
    <header className="decisionExistingHeader">
      <div><h4>Объекты реестра и проектируемые объекты – план изменений</h4>
        <small>Изменения остаются в проекте и не применяются к реестру.</small>
      </div>
      <span>{count.created>0&&count.created+' к созданию · '}{count.changed} изменено · {count.removed} к удалению</span>
    </header>
    <div className="decisionExistingList">
      {changes.map(change=>{
        const target=change.kind==='system'?selectedSystem:change.kind==='vm'?items.find(i=>i.id===change.id):change.kind==='segment'?segments?.find(i=>i.id===change.id):change.kind==='nic'?nics?.find(i=>i.id===change.id):change.kind==='business_link'?businessLinks?.find(i=>i.id===change.id):change.kind==='new_business_link'?businessProcesses?.find(i=>i.id===change.id):flows.find(i=>i.id===change.id)
        return <article key={change.kind+':'+change.id} className={'decisionExistingCard '+change.action}>
          <header>
            <span>{change.action==='create'?'Планируется создание':change.action==='update'?'Изменится':'Планируется удаление'} · {kindLabels[change.kind]}</span>
            <strong>{change.before.name||change.after?.name||target?.name||change.id}</strong>
            {isNewArchitecture(change.kind)&&<small>Проектный ID: {change.id}</small>}
            {change.kind==='nic'&&<small>Компонент: {names.get(change.before.item_id)||change.before.item_id} · ID: {change.id}</small>}
            {editable&&<button type="button" disabled={busy||restrictedLifecycle||(change.kind==='flow_path'&&(!canPlanFlowPaths||!flowPaths?.some(path=>path.id===change.id)))||((change.kind==='segment'||change.kind==='nic'||change.kind==='business_link'||change.kind==='new_business_link')&&!target)} onClick={()=>choose(change.kind,change.id)}>Изменить план</button>}
          </header>
          <DecisionArchitectureDiff change={change} names={endpointNames} systems={systemNames}/>
          <DecisionNetworkDiff change={change} names={endpointNames} hopNames={hopNames} segmentNames={segmentNames}/>
          <table><thead><tr><th>Поле</th><th>Было</th><th>Планируется</th></tr></thead><tbody>{existingDiff(change).map(diff=><tr key={diff.key}>
            <th scope="row">{diff.label}</th><td>{fieldName(diff.key,diff.before)}</td>
            <td aria-label={'После: '+diff.label}>{change.action==='remove'?'Удалить':fieldName(diff.key,diff.after)}</td>
          </tr>)}</tbody></table>
          {!!change.impacts?.length&&<div className="decisionExistingImpacts" role="note">
            <strong>Зависимости, требующие проверки</strong>
            {change.impacts.map(x=><span key={x}>{x}</span>)}
          </div>}
          <div className="decisionExistingActions">
            {onFocus&&(change.kind==='vm'||change.kind==='flow'||change.kind==='flow_path'||change.kind==='new_segment'||(change.kind==='nic'&&localIds.has(change.before.item_id)))&&<button type="button" onClick={()=>{
              if(unsaved&&!window.confirm('Отбросить несохранённые изменения перед переходом на схему?'))return
              if(change.kind==='nic')onFocus('vm',change.before.item_id)
              else if(change.kind==='flow_path')onFocus('flow',change.id)
              else if(change.kind==='vm'||change.kind==='flow'||change.kind==='new_segment')onFocus(change.kind,change.id)
            }}>{change.kind==='nic'?'Компонент на схеме':'На схеме'}</button>}
            {editable&&<button type="button" disabled={busy||restrictedLifecycle} onClick={()=>{
              if(!window.confirm('Убрать запланированное изменение? Действующий объект останется без изменений.'))return
              void onSave(changes.filter(c=>c.id!==change.id||c.kind!==change.kind).map(existingInput))
            }}>Отменить план</button>}
          </div>
        </article>
      })}
      {!changes.length&&<p className="decisionExistingEmpty">{scopeLimited?'В доступной области изменений действующих объектов нет.':'Изменений действующих объектов пока нет.'}</p>}
    </div>
    {editable&&<div className="decisionExistingEditor">
      <h4>Запланировать изменение</h4>
      {busy&&<p role="status">Сохраняем изменения… Дождитесь завершения записи.</p>}
      <fieldset disabled={busy} className="decisionExistingControls" aria-label="Параметры изменения">
      <div className="decisionExistingControlGrid">
      <label>Тип объекта<select aria-label="Тип изменяемого объекта" value={kind}
        onChange={e=>{const next=e.target.value as ExistingKind;choose(next,next==='system'?selectedSystem?.id||'':'')}}>
        {selectedSystem&&<option value="system">Информационная система решения</option>}
        {selectedSystem&&<option value="new_system">Новая информационная система</option>}
        {segments&&<option value="new_segment">Новый сетевой сегмент (зона / VRF / VLAN)</option>}
        {canPlanNics&&<option value="new_nic">Новый сетевой интерфейс (NIC)</option>}
        {canPlanNics&&nics&&<option value="nic">Действующий сетевой интерфейс (NIC)</option>}
        <option value="vm">Компонент / ВМ</option>
        <option value="flow">Технический поток</option>
        {canPlanFlowPaths&&<option value="flow_path">Заявленный сетевой путь потока</option>}
        {segments&&<option value="segment">Сетевой сегмент</option>}
        {businessLinks&&<option value="business_link">Связь ИС с бизнес-процессом</option>}
        {businessProcesses&&<option value="new_business_link">Новая связь ИС с бизнес-процессом</option>}
      </select></label>
      {isNewArchitecture(kind)?<div className="decisionExistingActions"><small>Новый объект остаётся в проекте и не создаёт запись CMDB.</small><button type="button" disabled={busy} onClick={()=>choose(kind,'')}>Добавить ещё объект</button></div>:<label>{kind==='new_business_link'?'Бизнес-процесс':'Объект'}<select aria-label={kind==='new_business_link'?'Бизнес-процесс':'Действующий объект для изменения'} value={id} onChange={e=>choose(kind,e.target.value)}>
        <option value="">{kind==='new_business_link'?'Выберите бизнес-процесс':'Выберите объект'}</option>
        {candidates.map(item=><option key={item.id} value={item.id}>{item.name}{kind==='segment'?' · '+SEGMENT_TYPES[(item as DecisionSegment).kind]:kind==='nic'?' · '+(names.get((item as DecisionNIC).item_id)||(item as DecisionNIC).item_id):''}</option>)}
      </select></label>}
      {id&&editing&&<form onSubmit={stage}>
        {kind!=='new_business_link'&&!isNewArchitecture(kind)&&<label>Действие<select aria-label="Планируемое действие" value={action} onChange={e=>setAction(e.target.value as 'update'|'remove')}>
          <option value="update">Изменить параметры</option>
          {(kind==='vm'||kind==='flow'||kind==='nic'||(kind==='segment'&&selectedSegment?.can_remove))&&<option value="remove">Запланировать удаление</option>}
        </select></label>}
        {action!=='remove'?(kind==='flow_path'?<DecisionPathEditor key={id} value={values.hops||'[]'} options={pathOptions} onChange={hops=>setValues(v=>({...v,hops}))}/>:<div className="decisionExistingFields">
          {keys.map(key=><label key={key}>{labels[key]}
            {(key==='kind'||key==='verification')?<select aria-label={'Новое значение: '+labels[key]} value={values[key]||''}
              onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}>
              {(key==='kind'?(kind==='new_segment'?['zone','vrf','vlan']:['vm','server','host']):['draft','assumed','verified']).map(x=><option key={x} value={x}>{x}</option>)}
            </select>:(key==='source_id'||key==='target_id')?<select aria-label={'Новое значение: '+labels[key]} value={values[key]||''}
              onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}>
              {items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
            </select>:kind==='new_nic'&&key==='item_id'?<select required aria-label={'Новое значение: '+labels[key]} value={values[key]||''} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}>
              <option value="">Выберите компонент</option>{nicItems.map(item=><option key={item.id} value={item.id}>{item.name}{proposedItems.some(p=>p.id===item.id)?' · проект':' · реестр'}</option>)}
            </select>:(kind==='new_nic'||kind==='nic')&&['zone_id','vlan_id','vrf_id'].includes(key)?<select aria-label={'Новое значение: '+labels[key]} value={values[key]||''} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}>
              <option value="">Не задано</option>{nicSegments.filter(seg=>seg.kind===key.replace('_id','')&&(!retiredSegments.has(seg.id)||values[key]===seg.id)).map(seg=><option key={seg.id} value={seg.id}>{seg.name}{changes.some(c=>c.kind==='new_segment'&&c.id===seg.id)?' · проект':' · реестр'}</option>)}
            </select>:key==='description'||key==='data_description'?<textarea
              maxLength={kind==='segment'||kind==='new_segment'?2000:4000} aria-label={'Новое значение: '+labels[key]} value={values[key]||''}
              onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/>
            :<input maxLength={key==='role'||(key==='name'&&(kind==='new_nic'||kind==='nic'))?100:key==='name'?250:key==='ip_address'?120:undefined} required={key==='role'||(key==='name'&&(isNewArchitecture(kind)||kind==='nic'||kind==='segment'))} aria-label={'Новое значение: '+labels[key]} value={values[key]||''}
              onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/>}
          </label>)}
        </div>):<p>{kind==='segment'?'Удаление сегмента только запланировано. Сначала переназначьте или удалите все связанные интерфейсы; заявленные маршруты должны быть отвязаны отдельно. '+(activeSegmentNics.length?'Осталось подключений: '+activeSegmentNics.length+'.':'Связанные интерфейсы в плане отсутствуют.'):kind==='nic'?'Удаление интерфейса только запланировано. Проверьте связность потоков компонента. Реестр не меняется.':'Удаление только запланировано. Подключённые потоки нужно предварительно отметить к удалению или перенаправить. Реальные объекты не удаляются.'}</p>}
        {plannedRewire&&<p role="note">Путь относится к проектируемым концам потока: {fieldName('source_id',plannedRewire.after?.source_id||'')} → {fieldName('target_id',plannedRewire.after?.target_id||'')}. Можно сохранить текущий порядок узлов как явно заявленный для новых концов.</p>}
        {error&&<p role="alert">{error}</p>}
        <div className="decisionExistingActions">
          <button type="submit" className="primary" disabled={busy||restrictedLifecycle}>Сохранить в черновик</button>
          <button type="button" onClick={()=>{
            if(unsaved&&!window.confirm('Отменить несохранённые изменения?'))return
            setEditing(false);setError('')
          }}>Отмена</button>
        </div>
      </form>}
      {kind==='nic'&&<small>{nics?.length?'Можно изменить имя, IP и явные привязки к проектируемым или доступным сетям. Компонент остаётся прежним.':'Нет интерфейсов выбранной ИС.'}</small>}
      {restrictedLifecycle&&<p role="status">Для изменения плана жизненного цикла сети необходим доступ ко всем слоям зависимостей.</p>}
      {kind==='segment'&&<small>{selectedSegment?.can_rename?'Можно изменить название и описание. Тип и реальные сетевые настройки остаются прежними.':segments?.length?'Для этой сети доступно описание; изменение названия и вывод из реестра ограничены.':'Нет доступных сетевых сегментов для изменения.'}</small>}
      {kind==='new_business_link'&&<small>{businessProcesses?.length?'Связь с выбранным процессом появится только в проекте.':'Нет доступных процессов без связи с этой ИС.'}</small>}
      {kind==='business_link'&&<small>{businessLinks?.length?'Можно предложить роль ИС в процессе. Связь и её участники в реестре останутся прежними.':'Нет доступных связей с бизнес-процессами для изменения.'}</small>}
      {!id&&kind==='vm'&&<small>Для удаления ВМ сначала запланируйте удаление её подключённых потоков и отсоединение сетевых интерфейсов.</small>}
      </div></fieldset>
    </div>}
  </section>
}
