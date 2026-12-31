import {DrawerHeader} from './DrawerHeader'
import FlowAttributeMatrix from './FlowAttributeMatrix'
import {FlowContextCount} from './FlowContextCount'
import React, {useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react'

type Flow={id:string;name:string;source_id:string;target_id:string;data_description:string}
type ObjectItem={id:string;name:string}
type Component={id:string;name:string;system_id:string}
type Process={id:string;name:string}
type Attribute={id:string;code:string;name:string;description:string;data_type:string;sensitivity:string}
type Use={id:string;flow_id:string;attribute_id:string;process_id:string|null;consumer_system_id:string|null;purpose:string;verification:string}
type DataMap={flow_id:string;attributes:(Omit<Use,'flow_id'>&{code:string;name:string;consumer_system_name:string|null;process_name:string|null;sensitivity:string})[]}
type MapQuery={flowId:string}
type MapResult={query:MapQuery;state:'ready';data:DataMap}|{query:MapQuery;state:'error'}
type BindingDraft={attribute:string;system:string;process:string;purpose:string;status:string}
type Request=<T>(url:string,init?:RequestInit)=>Promise<T>
const dataTabs=['map','catalog','matrix'] as const
type DataTab=typeof dataTabs[number]
type Props={canEdit:boolean;canSeedDemo:boolean;demo:boolean;initialTab?:DataTab;request:Request;flows:Flow[];systems:ObjectItem[];components:Component[];processes:Process[];initialFlowId:string;onClose:()=>void}

const emptyBinding:BindingDraft={attribute:'',system:'',process:'',purpose:'',status:'draft'}
const emptyAttribute={code:'',name:'',description:'',data_type:'string',sensitivity:'unclassified'}
const attributeFields=['code','name','description','data_type','sensitivity'] as const
const sensitivityNames:Record<string,string>={unclassified:'Не классифицировано',internal:'Внутренние',personal:'Персональные',restricted:'Ограниченный доступ'}
const statuses:Record<string,string>={draft:'Черновик',assumed:'Предполагается',verified:'Подтверждено'}

export default function FlowDataCatalog({canEdit,canSeedDemo,demo,request,flows,systems,components,processes,initialFlowId,onClose,initialTab='map'}:Props){
  const [tab,setTab]=useState<DataTab>(initialTab)
  const tabGroupId=useId()
  const tabButtons=useRef<Partial<Record<DataTab,HTMLButtonElement>>>({})
  const [tabStop,setTabStop]=useState<DataTab|null>(null)
  const flowSelector=useRef<HTMLSelectElement>(null)
  const attributeCode=useRef<HTMLInputElement>(null)
  const [focusRequest,requestFocus]=useState<{target:'flow'|'attribute'}|null>(null)
  useLayoutEffect(()=>{
    if(!focusRequest)return
    const control=focusRequest.target==='flow'?flowSelector.current:attributeCode.current
    control?.focus()
  },[focusRequest])

  function moveTabFocus(event:React.KeyboardEvent<HTMLButtonElement>,current:DataTab){
    const index=dataTabs.indexOf(current)
    const next=event.key==='Home'?0:event.key==='End'?dataTabs.length-1:
      event.key==='ArrowLeft'?(index+dataTabs.length-1)%dataTabs.length:
      event.key==='ArrowRight'?(index+1)%dataTabs.length:-1
    if(next<0||event.altKey||event.ctrlKey||event.metaKey)return
    event.preventDefault()
    tabButtons.current[dataTabs[next]]?.focus()
  }
  const [flowId,setFlowId]=useState(initialFlowId||flows[0]?.id||'')
  const [attributes,setAttributes]=useState<Attribute[]>([])
  const [uses,setUses]=useState<Use[]>([])
  const [loading,setLoading]=useState(true)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [catalogError,setCatalogError]=useState('')
  const [notice,setNotice]=useState('')
  const [query,setQuery]=useState('')
  const [attrDraft,setAttrDraft]=useState(emptyAttribute)
  const [attrBaseline,setAttrBaseline]=useState(emptyAttribute)
  const [editId,setEditId]=useState('')
  const [attrFormOpen,setAttrFormOpen]=useState(false)
  const [bindingDrafts,setBindingDrafts]=useState<Record<string,BindingDraft>>({})
  const [filterSystem,setFilterSystem]=useState('')
  const [filterProcess,setFilterProcess]=useState('')
  const [mapResult,setMapResult]=useState<MapResult|null>(null)
  const [mapReload,setMapReload]=useState(0)
  // A result belongs to this request generation, not merely to a flow ID.
  // A → B → A must not revive the first A result while the new A loads.
  const selected=flows.find(flow=>flow.id===flowId)
  const activeFlowId=tab==='map'?selected?.id:undefined
  const mapQuery=useMemo<MapQuery|null>(()=>activeFlowId?{flowId:activeFlowId}:null,
    [activeFlowId,request,mapReload])
  const currentResult=mapQuery&&mapResult?.query===mapQuery?mapResult:null
  const map=currentResult?.state==='ready'?currentResult.data:null
  const binding=bindingDrafts[flowId]??emptyBinding
  const attrDirty=attrFormOpen&&attributeFields.some(field=>attrDraft[field]!==attrBaseline[field])

  const reload=useCallback(async()=>{
    setLoading(true)
    setCatalogError('')
    try{
      const [a,u]=await Promise.all([request<Attribute[]>('/api/data-attributes'),request<Use[]>('/api/flow-data-uses')])
      setAttributes(a);setUses(u);setError('')
    }catch(e){setCatalogError('Не удалось загрузить определения и привязки атрибутов: '+String(e))}
    finally{setLoading(false)}
  },[request])
  useEffect(()=>{void reload()},[reload])
  useEffect(()=>{
    if(!mapQuery)return
    let active=true
    const controller=new AbortController()
    request<DataMap>('/api/flows/'+encodeURIComponent(mapQuery.flowId)+'/data-map',{signal:controller.signal})
      .then(result=>{
        if(!active)return
        if(result?.flow_id!==mapQuery.flowId||!Array.isArray(result.attributes)){
          setMapResult({query:mapQuery,state:'error'})
          return
        }
        setMapResult({query:mapQuery,state:'ready',data:result})
      })
      .catch(()=>{if(active)setMapResult({query:mapQuery,state:'error'})})
    return()=>{active=false;controller.abort()}
  },[mapQuery,request])

  const source=components.find(c=>c.id===selected?.source_id)
  const target=components.find(c=>c.id===selected?.target_id)
  const relevant=map?.attributes??[]
  const filtered=relevant.filter(row=>
    (!filterSystem||row.consumer_system_id===filterSystem)&&
    (!filterProcess||row.process_id===filterProcess))
  const catalogRows=attributes.filter(a=>(a.code+' '+a.name+' '+a.description).toLowerCase().includes(query.toLowerCase()))

  function selectFlow(id:string){
    if(busy)return
    setFlowId(id);setFilterSystem('');setFilterProcess('');setNotice('');setError('')
  }
  function updateBinding(patch:Partial<BindingDraft>){
    setBindingDrafts(previous=>({...previous,[flowId]:{...(previous[flowId]??emptyBinding),...patch}}))
  }
  function invalidateMap(){setMapReload(value=>value+1)}
  function canDiscardAttribute(){
    return !busy&&(!attrDirty||window.confirm('Отменить несохранённые изменения атрибута?'))
  }
  function resetAttributeForm(){
    setAttrFormOpen(false);setEditId('');setAttrDraft(emptyAttribute);setAttrBaseline(emptyAttribute)
  }
  function cancelAttribute(){
    if(!canDiscardAttribute())return
    resetAttributeForm();setError('')
  }
  function editAttribute(a?:Attribute){
    const id=a?.id??''
    if(busy||!canEdit)return
    if(attrFormOpen&&editId===id){setTab('catalog');requestFocus({target:'attribute'});return}
    if(!canDiscardAttribute())return
    const values=a?{code:a.code,name:a.name,description:a.description,data_type:a.data_type,sensitivity:a.sensitivity}:emptyAttribute
    setEditId(id);setAttrBaseline(values);setAttrDraft(values)
    setAttrFormOpen(true);setTab('catalog');setError('');requestFocus({target:'attribute'})
  }
  async function saveAttribute(e:React.FormEvent){
    e.preventDefault()
    if(busy||!canEdit)return
    setBusy(true);setError('')
    try{
      await request('/api/data-attributes'+(editId?'/'+editId:''),{method:editId?'PUT':'POST',body:JSON.stringify(attrDraft)})
      resetAttributeForm();setNotice('Атрибут сохранён');await reload()
    }catch(e){setError('Не удалось сохранить атрибут: '+String(e))}finally{setBusy(false)}
  }
  async function addLink(e:React.FormEvent){
    e.preventDefault()
    if(busy||!canEdit||!map||loading||catalogError||!binding.attribute)return
    const owner=map.flow_id
    setBusy(true);setError('')
    try{
      await request('/api/flow-data-uses',{method:'POST',body:JSON.stringify({
        flow_id:owner,attribute_id:binding.attribute,consumer_system_id:binding.system||null,
        process_id:binding.process||null,purpose:binding.purpose,verification:binding.status
      })})
      setBindingDrafts(previous=>({...previous,[owner]:emptyBinding}))
      invalidateMap();setNotice('Атрибут привязан к потоку');await reload()
    }catch(e){setError('Не удалось добавить привязку: '+String(e))}finally{setBusy(false)}
  }
  async function unlink(id:string){
    if(busy||!canEdit||!map||!map.attributes.some(row=>row.id===id))return
    if(!window.confirm('Удалить привязку атрибута? Сам атрибут останется в справочнике.'))return
    setBusy(true);setError('')
    try{await request('/api/flow-data-uses/'+encodeURIComponent(id),{method:'DELETE'});invalidateMap();setNotice('Привязка удалена');await reload()}
    catch(e){setError('Не удалось удалить привязку: '+String(e))}finally{setBusy(false)}
  }
  async function loadDemoAttributes(){
    if(busy||!canSeedDemo)return
    setBusy(true);setError('');setNotice('')
    try{
      const result=await request<{added_attributes:number;added_mappings:number}>('/api/demo/attributes',{method:'POST'})
      invalidateMap();await reload()
      setNotice('Демо загружено: '+result.added_attributes+' новых атрибутов, '+result.added_mappings+' привязок. Повторная загрузка не создаёт дубликатов.')
    }catch(e){setError('Не удалось загрузить демонстрационные атрибуты: '+String(e))}
    finally{setBusy(false)}
  }
  function close(){
    if(!canDiscardAttribute())return
    onClose()
  }
  return <div className="architectureDrawerBackdrop" data-workspace-draft={attrDirty} data-workspace-save-pending={busy} onMouseDown={e=>{if(e.target===e.currentTarget)close()}}>
    <aside className={"architectureDrawer flowDataDrawer"+(tab==='matrix'?" flowDataMatrixDrawer":"")} role="dialog" aria-modal="true" aria-label="Атрибуты потоков данных">
      <DrawerHeader context={tab!=='matrix'&&selected?'Поток · '+selected.name:'Потоки'} title="Атрибуты потоков" onClose={close} closeLabel="Закрыть справочник" busy={busy}/>
      <p className="hint">Справочник хранит определения полей, но не значения персональных данных. Один атрибут может участвовать в разных потоках и бизнес-процессах.</p>
      {!canEdit&&<p className="hint demoWriteNotice" role="status">{demo?'Демонстрационный режим · Атрибуты доступны для просмотра.':'Только просмотр · У вашей роли нет права менять атрибуты и привязки.'}</p>}
      {canSeedDemo&&tab!=='matrix'&&<button type="button" disabled={busy} onClick={()=>void loadDemoAttributes()}>Загрузить демоатрибуты и привязки к потокам</button>}
      <div className="componentInspectorTabs" role="tablist" aria-label="Представление данных"
        onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setTabStop(null)}}>
        {dataTabs.map(id=><button key={id} type="button" role="tab"
          id={tabGroupId+'-tab-'+id} aria-controls={tabGroupId+'-panel-'+id}
          aria-selected={tab===id} tabIndex={(tabStop??tab)===id?0:-1} className={tab===id?'current':''}
          ref={element=>{if(element)tabButtons.current[id]=element;else delete tabButtons.current[id]}}
          onFocus={()=>setTabStop(id)} onKeyDown={event=>moveTabFocus(event,id)} onClick={()=>setTab(id)}>
          {id==='map'?'Данные потока':id==='catalog'?'Справочник ('+attributes.length+')':'Матрица'}
        </button>)}
      </div>
      {loading&&<p role="status">Загрузка атрибутов…</p>}
      {catalogError&&<p className="kisError" role="alert">{catalogError} <button type="button" onClick={()=>void reload()}>Повторить загрузку</button></p>}
      {tab!=='matrix'&&error&&<p className="kisError" role="alert">{error}</p>}
      <div role="tabpanel" id={tabGroupId+'-panel-matrix'} aria-labelledby={tabGroupId+'-tab-matrix'} hidden={tab!=='matrix'}>
        {tab==='matrix'&&!loading&&!catalogError&&<FlowAttributeMatrix flows={flows} attributes={attributes} uses={uses}
        systems={systems} processes={processes} statuses={statuses} sensitivityNames={sensitivityNames}
        onOpenFlow={id=>{if(busy)return;selectFlow(id);setTab('map');requestFocus({target:'flow'})}}/>}
      </div>
      {notice&&<p className="hint" role="status">{notice}</p>}
      <div role="tabpanel" id={tabGroupId+'-panel-map'} aria-labelledby={tabGroupId+'-tab-map'} hidden={tab!=='map'}>
      {tab==='map'&&<>
        <label className="flowDataField">Поток данных<select ref={flowSelector} aria-label="Выбрать поток для атрибутов" value={flowId} disabled={busy} onChange={e=>selectFlow(e.target.value)}><option value="">Выберите поток</option>{flows.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label>
        {selected&&<div className="flowDataRoute"><strong>{source?.name||'Источник'} → {target?.name||'Получатель'}</strong><small>{systems.find(s=>s.id===source?.system_id)?.name||'Неизвестная ИС'} → {systems.find(s=>s.id===target?.system_id)?.name||'Неизвестная ИС'}</small><p>{selected.data_description||'Описание состава данных отсутствует'}</p></div>}
        {selected&&!currentResult&&<p role="status">Загрузка данных выбранного потока…</p>}
        {selected&&currentResult?.state==='error'&&<p className="kisError" role="alert">Не удалось загрузить данные выбранного потока. <button type="button" onClick={invalidateMap}>Повторить</button></p>}
        {selected&&map&&<><div className="flowDataCount"><FlowContextCount all={relevant} selected={filtered}/><span>{filtered.length} из {relevant.length} привязок к потребителям и процессам</span></div>
          <div className="flowDataFilters"><label>Система-потребитель<select aria-label="Фильтр системы-потребителя" value={filterSystem} onChange={e=>setFilterSystem(e.target.value)}><option value="">Все системы</option>{systems.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Бизнес-процесс<select aria-label="Фильтр бизнес-процесса" value={filterProcess} onChange={e=>setFilterProcess(e.target.value)}><option value="">Все БП</option>{processes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
          <div className="flowDataQuickFilters" aria-label="Быстрый выбор потребителя"><button type="button" aria-pressed={!filterSystem&&!filterProcess} onClick={()=>{setFilterSystem('');setFilterProcess('')}}>Все данные</button>{systems.filter(system=>relevant.some(row=>row.consumer_system_id===system.id)).map(system=><button key={system.id} type="button" aria-pressed={filterSystem===system.id} onClick={()=>{setFilterSystem(system.id);setFilterProcess('')}}>{system.name} · {new Set(relevant.filter(row=>row.consumer_system_id===system.id).map(row=>row.attribute_id)).size}</button>)}</div>
          <div className="flowDataRows" aria-label="Состав данных выбранного потока">{filtered.map(row=><article key={row.id} className="flowDataRow"><div><strong>{row.name}</strong><code>{row.code}</code></div><small>{row.consumer_system_name||'Без конкретного потребителя'} · {row.process_name||'Без привязки к БП'}</small><small>{sensitivityNames[row.sensitivity]||row.sensitivity} · {statuses[row.verification]||row.verification}</small>{row.purpose&&<p>{row.purpose}</p>}{canEdit&&<button type="button" disabled={busy} onClick={()=>void unlink(row.id)}>Убрать из потока</button>}</article>)}{!filtered.length&&<p className="hint">Атрибутов для выбранного контекста нет. Это не подтверждает отсутствие данных в реальной интеграции.</p>}</div>
          {canEdit&&<form className="flowDataLinkForm" onSubmit={addLink}><h3>Привязать атрибут</h3><label>Атрибут<select required aria-label="Атрибут для привязки" value={binding.attribute} onChange={e=>updateBinding({attribute:e.target.value})}><option value="">Выберите из справочника</option>{attributes.map(a=><option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}</select></label><div className="flowDataFilters"><label>Потребитель<select aria-label="Потребитель атрибута" value={binding.system} onChange={e=>updateBinding({system:e.target.value})}><option value="">Для всех / не указан</option>{systems.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label><label>Бизнес-процесс<select aria-label="Процесс атрибута" value={binding.process} onChange={e=>updateBinding({process:e.target.value})}><option value="">Без привязки</option>{processes.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div><label>Для чего используется<textarea value={binding.purpose} onChange={e=>updateBinding({purpose:e.target.value})} placeholder="Например, поиск сотрудника в справочнике"/></label><label>Достоверность<select value={binding.status} onChange={e=>updateBinding({status:e.target.value})}><option value="draft">Черновик</option><option value="assumed">Предположение</option><option value="verified">Подтверждено</option></select></label><div className="drawerFormActions"><button type="button" onClick={()=>editAttribute()}>+ Новый атрибут</button><button type="submit" className="primary" disabled={busy||loading||Boolean(catalogError)||!binding.attribute}>{busy?'Сохранение…':'Привязать'}</button></div></form>}
        </>}
      </>}
      </div>
      <div role="tabpanel" id={tabGroupId+'-panel-catalog'} aria-labelledby={tabGroupId+'-tab-catalog'} hidden={tab!=='catalog'}>
      {tab==='catalog'&&<><div className="flowDataCatalogToolbar"><input type="search" aria-label="Поиск атрибутов" placeholder="Код, название, описание…" value={query} onChange={e=>setQuery(e.target.value)}/>{canEdit&&<button type="button" onClick={()=>editAttribute()}>+ Атрибут</button>}</div>
        {canEdit&&attrFormOpen&&<form className="flowDataLinkForm" onSubmit={saveAttribute}><h3>{editId?'Редактировать атрибут':'Новый атрибут'}</h3><label>Уникальный код<input ref={attributeCode} required pattern={'[A-Za-z0-9_.\\-]+'} maxLength={160} disabled={busy} value={attrDraft.code} onChange={e=>setAttrDraft({...attrDraft,code:e.target.value})} placeholder="employee.department_code"/></label><label>Название<input required maxLength={250} disabled={busy} value={attrDraft.name} onChange={e=>setAttrDraft({...attrDraft,name:e.target.value})}/></label><label>Описание<textarea maxLength={4000} disabled={busy} value={attrDraft.description} onChange={e=>setAttrDraft({...attrDraft,description:e.target.value})}/></label><label>Тип данных<input maxLength={80} disabled={busy} value={attrDraft.data_type} onChange={e=>setAttrDraft({...attrDraft,data_type:e.target.value})}/></label><label>Классификация<select disabled={busy} value={attrDraft.sensitivity} onChange={e=>setAttrDraft({...attrDraft,sensitivity:e.target.value})}>{Object.entries(sensitivityNames).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label><div className="drawerFormActions"><button type="button" disabled={busy} onClick={cancelAttribute}>Отмена</button><button className="primary" disabled={busy}>{busy?'Сохранение…':'Сохранить атрибут'}</button></div></form>}
        <div className="flowDataRows">{catalogRows.map(a=><article key={a.id} className="flowDataRow"><div><strong>{a.name}</strong><code>{a.code}</code></div><p>{a.description||'Описание не заполнено'}</p><small>{a.data_type} · {sensitivityNames[a.sensitivity]||a.sensitivity}</small>{canEdit&&<button type="button" onClick={()=>editAttribute(a)}>Редактировать</button>}</article>)}{!catalogRows.length&&<p className="hint">Атрибуты не найдены.</p>}</div>
      </>}
      </div>
    </aside>
  </div>
}
