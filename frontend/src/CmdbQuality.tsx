import {useEffect,useMemo,useState} from 'react'
import {downloadMatrixCsv} from './matrixCsv'
import CmdbPortfolio from './CmdbPortfolio'
import './cmdbQuality.css'

type QualityRow={ci_id:string;name:string;ci_class:string;class_label?:string;
  missing:string[];missing_labels?:string[];completeness_percent:number;verified:boolean;
  stale:boolean;verified_at?:string|null;source_system:string}
type QualityReport={total:number;verified:number;stale:number;missing_required:number;stale_days:number;items:QualityRow[]}
type Filter='all'|'missing'|'unverified'|'stale'|'current'
type Props={request:<T>(path:string,init?:RequestInit)=>Promise<T>;canOpen:(id:string)=>boolean;
  onOpen:(id:string)=>void;canManageSchema:boolean;refreshKey:number}

const status=(row:QualityRow)=>!row.verified?'Не подтверждена':row.stale?'Требует перепроверки':'Подтверждена'
const fields=(row:QualityRow)=>row.missing_labels??row.missing
const dateText=(value?:string|null)=>value?new Date(value).toLocaleDateString('ru-RU'):'—'
const pageSize=25

export default function CmdbQuality({request,canOpen,onOpen,canManageSchema,refreshKey}:Props){
  const [portfolio,setPortfolio]=useState(false)
  const [report,setReport]=useState<QualityReport|null>(null)
  const [days,setDays]=useState(90)
  const [refresh,setRefresh]=useState(0)
  const [error,setError]=useState('')
  const [loading,setLoading]=useState(true)
  const [filter,setFilter]=useState<Filter>('all')
  const [classId,setClassId]=useState('')
  const [query,setQuery]=useState('')
  const [page,setPage]=useState(0)
  useEffect(()=>{
    let active=true
    setLoading(true);setError('');setReport(null);setPage(0)
    void request<QualityReport>('/api/cmdb/quality?stale_days='+days).then(next=>{
      if(!active)return
      if(!Array.isArray(next?.items)||next.stale_days!==days)throw new Error('Ответ отчёта не соответствует запросу')
      setReport(next)
    }).catch(err=>{if(active)setError('Не удалось получить отчёт CMDB: '+(err instanceof Error?err.message:String(err)))})
      .finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[request,days,refresh,refreshKey])
  const classes=useMemo(()=>Array.from(new Map((report?.items??[]).map(row=>[row.ci_class,row.class_label||row.ci_class]))).sort((a,b)=>a[1].localeCompare(b[1],'ru')),[report])
  const rows=useMemo(()=>(report?.items??[]).filter(row=>{
    if(classId&&row.ci_class!==classId)return false
    if(filter==='missing'&&!row.missing.length)return false
    if(filter==='unverified'&&row.verified)return false
    if(filter==='stale'&&!row.stale)return false
    if(filter==='current'&&(!row.verified||row.stale||row.missing.length))return false
    const text=[row.name,row.ci_id,row.source_system,...fields(row)].join(' ').toLocaleLowerCase('ru')
    return text.includes(query.trim().toLocaleLowerCase('ru'))
  }).sort((a,b)=>a.completeness_percent-b.completeness_percent||a.name.localeCompare(b.name,'ru')||a.ci_id.localeCompare(b.ci_id)),[report,classId,filter,query])
  const pages=Math.max(1,Math.ceil(rows.length/pageSize))
  const visiblePage=Math.min(page,pages-1)
  const exportRows=()=>downloadMatrixCsv('cmdb-quality.csv',[
    ['ID КЕ','Название','Класс','Полнота (%)','Не заполнено','Подтверждение','Последняя проверка','Источник'],
    ...rows.map(row=>[row.ci_id,row.name,row.class_label||row.ci_class,row.completeness_percent,fields(row).join(', '),status(row),row.verified_at||'',row.source_system])
  ])
  if(portfolio)return <CmdbPortfolio request={request} canOpen={id=>id.startsWith('system:')&&canOpen(id)} onOpen={onOpen} canManageSchema={canManageSchema} refreshKey={refreshKey} onBack={()=>{setPortfolio(false);setRefresh(v=>v+1)}}/>
  return <section className="cmdbQualityPanel" role="region" aria-label="Качество данных CMDB">
    <div className="cmdbQualityHeading"><div><h3>Качество данных CMDB</h3><p>Все КЕ реестра: системы, компоненты и процессы. Полнота по обязательным полям класса; проверка и заполненность – разные показатели.</p></div>
      <div className="workspaceActionBar"><button type="button" onClick={()=>setPortfolio(true)}>Портфель ИС</button><button type="button" onClick={()=>{setReport(null);setLoading(true);setRefresh(v=>v+1)}} disabled={loading}>Обновить отчёт</button></div></div>
    <div className="cmdbQualityFilters">
      <label>Срок актуальности<select aria-label="Срок актуальности" value={days} onChange={e=>{setReport(null);setLoading(true);setDays(Number(e.target.value))}}>
        {[30,60,90,180,365].map(value=><option key={value} value={value}>{value} дней</option>)}</select></label>
      <label>Состояние<select aria-label="Состояние качества" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0)}}>
        <option value="all">Все КЕ</option><option value="missing">Не заполнены поля</option><option value="unverified">Не подтверждены</option><option value="stale">Требуют перепроверки</option><option value="current">Актуальны и заполнены</option></select></label>
      <label>Класс<select aria-label="Класс КЕ" value={classId} onChange={e=>{setClassId(e.target.value);setPage(0)}}><option value="">Все классы</option>{classes.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
      <label>Поиск<input type="search" aria-label="Поиск КЕ" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Название, ID, источник"/></label>
    </div>
    {loading&&<p role="status">Загружаем отчёт…</p>}
    {error&&<p role="alert">{error}</p>}
    {report&&!loading&&<>
      <div className="cmdbQualityMetrics" aria-label="Общие показатели CMDB">
        {[['Всего КЕ',report.total,'all'],['Не заполнены',report.missing_required,'missing'],['Не подтверждены',report.total-report.verified,'unverified'],['Требуют перепроверки',report.stale,'stale']].map(([label,count,key])=>
          <button type="button" key={key} aria-pressed={filter===key} onClick={()=>{setFilter(key as Filter);setClassId('');setQuery('');setPage(0)}}><strong>{count}</strong><span>{label}</span></button>)}
      </div>
      <p className="hint">Показатели могут пересекаться. Отсутствие замечаний к полям не подтверждает достоверность связей. Актуальность – не старше {report.stale_days} дней.</p>
      <div className="cmdbQualityResult"><span role="status">Найдено: {rows.length} из {report.total}</span><button type="button" disabled={!rows.length} onClick={exportRows}>Экспорт CSV ({rows.length})</button></div>
      {!rows.length?<p role="status">{report.total?'Нет КЕ по выбранным фильтрам.':'В реестре ещё нет КЕ.'}</p>:
        <div className="cmdbQualityTableWrap" role="region" aria-label="Результаты качества КЕ" tabIndex={0}><table className="workspaceTable cmdbQualityTable"><thead><tr><th>КЕ</th><th>Полнота</th><th>Не заполнено</th><th>Подтверждение</th><th>Источник</th></tr></thead><tbody>
          {rows.slice(visiblePage*pageSize,(visiblePage+1)*pageSize).map(row=><tr key={row.ci_id}>
            <td>{canOpen(row.ci_id)?<button type="button" className="entityName" onClick={()=>onOpen(row.ci_id)}>{row.name}</button>:<strong>{row.name}</strong>}<small>{row.class_label||row.ci_class}</small><small className="cmdbQualityId">{row.ci_id}</small></td>
            <td><span>{row.completeness_percent}%</span><progress aria-label={'Полнота '+row.name} value={row.completeness_percent} max={100}/></td>
            <td>{fields(row).length?fields(row).join(', '):'—'}</td><td>{status(row)}<small>{dateText(row.verified_at)}</small></td><td>{row.source_system||'—'}</td>
          </tr>)}
        </tbody></table></div>}
      {pages>1&&<div className="cmdbQualityPagination"><button type="button" disabled={visiblePage===0} onClick={()=>setPage(visiblePage-1)}>Назад</button><span>Страница {visiblePage+1} из {pages}</span><button type="button" disabled={visiblePage+1===pages} onClick={()=>setPage(visiblePage+1)}>Далее</button></div>}
    </>}
  </section>
}
