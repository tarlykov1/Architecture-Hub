import {useEffect,useState} from 'react'
import {CmdbImpactContext,type ImpactContext} from './CmdbImpactContext'

type ConfigurationItem = {
  id:string
  name:string
  ci_class:string
  lifecycle:string
  owner:string|null
  criticality:string|null
  verified_at:string|null
  source:string
}
type Direction = 'downstream'|'upstream'
type ImpactEdge = {
  id:string
  kind:string
  origin:string
  name:string|null
  source_name:string
  target_name:string
  verified:boolean
  verification:string
}
type ImpactRow = {
  node:ConfigurationItem
  depth:number
  path:string[]
  relations:string[]
  path_edges?:ImpactEdge[]
  confidence:'known_relation'|'requires_verification'
}
type ImpactResponse = {
  affected:ImpactRow[]
  direction?:Direction
  disclaimer:string
  root?:ConfigurationItem
  context?:ImpactContext|null
}
type Props={
  ciId:string
  request:<T>(url:string,init?:RequestInit)=>Promise<T>
  onOpenComponent?:(id:string)=>void
}

const TYPE_LABEL:Record<string,string>={
  application:'Информационная система',
  vm:'Виртуальная машина',
  database:'База данных',
  service:'Сервис',
  business_process:'Бизнес-процесс',
}

const RELATION_LABEL:Record<string,string>={
  supplies_data_to:'Передача данных',
  supports:'Компонент обеспечивает ИС',
  supports_process:'ИС поддерживает процесс',
  depends_on:'Зависимость ИС',
}
const ORIGIN_LABEL:Record<string,string>={
  data_flow:'Реестр потоков',system_membership:'Состав ИС',
  process_system_link:'Связи ИС с БП',architecture_relation:'Логические связи',
}
const STATUS_LABEL:Record<string,string>={
  verified:'Подтверждена в реестре',unverified:'Не подтверждена',
  draft:'Черновик',assumed:'Предположение',
}

export default function CmdbImpact({ciId,request,onOpenComponent}:Props){
  const [depth,setDepth]=useState(2)
  const [direction,setDirection]=useState<Direction>('downstream')
  const [result,setResult]=useState<ImpactResponse|null>(null)
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState('')

  useEffect(()=>{
    let active=true
    setLoading(true);setError('');setResult(null)
    void request<ImpactResponse>('/api/cmdb/impact?ci_id='+encodeURIComponent(ciId)+'&depth='+depth+'&direction='+direction+'&include_context=true')
      .then(value=>{
        if(!active)return
        if(!Array.isArray(value?.affected)|| (value.root&&value.root.id!==ciId)|| (value.direction!==direction && !(direction==='downstream'&&!value.direction))){
          setError('Сведения о зависимостях CMDB недоступны.')
          return
        }
        const context=value.context
        if(context&&(context.root_id!==ciId||context.depth!==depth||context.direction!==direction||
          !['flows','data_uses','processes','services','interfaces','declared_hops','gaps'].every(key=>Array.isArray(context[key as keyof ImpactContext]))||!context.scope)){
          setError('Контекст относится к другой версии анализа. Обновите карточку.')
          return
        }
        setResult({...value,affected:value.affected.filter(row=>typeof row?.node?.id==='string')})
      })
      .catch(err=>{if(active)setError('Не удалось получить зависимости CMDB: '+(err instanceof Error?err.message:String(err)))})
      .finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[ciId,depth,direction,request])

  return <section className="cmdbImpact" role="region" aria-label="Анализ влияния CMDB">
    <header className="cmdbImpactHead">
      <div>
        <h3>Зависимости и влияние</h3>
        <p>CMDB показывает возможные последствия изменений по зарегистрированным связям.</p>
      </div>
    </header>
    <div className="cmdbImpactControls">
      <label>Направление
        <select aria-label="Направление зависимостей CMDB" value={direction} onChange={event=>{setResult(null);setLoading(true);setDirection(event.target.value as Direction)}}>
          <option value="downstream">Что может пострадать</option>
          <option value="upstream">От чего зависит</option>
        </select>
      </label>
      <label>Глубина
        <select value={depth} onChange={event=>{setResult(null);setLoading(true);setDepth(Number(event.target.value))}} aria-label="Глубина CMDB">
          <option value={1}>1 шаг</option><option value={2}>2 шага</option>
          <option value={3}>3 шага</option><option value={4}>4 шага</option>
          <option value={5}>5 шагов</option>
        </select>
      </label>
    </div>
    {loading&&<p role="status">Проверяем зарегистрированные зависимости…</p>}
    {error&&<p role="alert">{error}</p>}
    {result&&<>
      <div className="cmdbImpactSummary">
        <strong>{result.affected.length}</strong>
        <span>{direction==='downstream'?'потенциально затронутых КЕ и процессов':'возможных источников зависимости'}</span>
      </div>
      {!result.affected.length&&<p>Зависимости не зарегистрированы. Это не доказывает их отсутствие.</p>}
      <ol className="cmdbImpactList">
        {result.affected.map(row=><li key={row.node.id}>
          <div className="cmdbImpactItem">
            <div>
              <strong>{row.node.name}</strong>
              <small>{TYPE_LABEL[row.node.ci_class]||row.node.ci_class} · {row.depth} шаг(а)</small>
              <small>{row.confidence==='requires_verification'?'Связь требует проверки':'Связь зарегистрирована как подтверждённая'}</small>
              <small>Путь: {Array.isArray(row.relations)&&row.relations.length?row.relations.map(kind=>RELATION_LABEL[kind]||kind).join(' → '):'Не указан'}</small>
              {Array.isArray(row.path_edges)&&row.path_edges.length>0&&<details className="cmdbImpactEvidence">
                <summary>Основания связи ({row.path_edges.length})</summary>
                <ol>{row.path_edges.map((edge,index)=><li key={edge.id+':'+index}>
                  <strong>{edge.source_name} → {edge.target_name}</strong>
                  <small>{RELATION_LABEL[edge.kind]||edge.kind}{edge.name?' · '+edge.name:''}</small>
                  <small>Источник: {ORIGIN_LABEL[edge.origin]||'Не указан'} · {STATUS_LABEL[edge.verification]||'Статус неизвестен'}</small>
                  <small className="cmdbImpactReference">ID: {edge.id}</small>
                </li>)}</ol>
                <small>Стрелки показывают зарегистрированное направление влияния. Показан один кратчайший путь.</small>
              </details>}
            </div>
            {row.node.id.startsWith('component:')&&onOpenComponent&&
              <button type="button" onClick={()=>onOpenComponent(row.node.id.slice('component:'.length))}>Открыть КЕ</button>}
          </div>
        </li>)}
      </ol>
      {result.context&&<CmdbImpactContext value={result.context}/>}
      {result.context===null&&<p>Расширенный контекст доступен после входа.</p>}
      <p className="cmdbImpactDisclaimer">{result.disclaimer}</p>
    </>}
  </section>
}
