import {useEffect,useMemo,useState,type FormEvent} from 'react'
import {downloadMatrixCsv} from './matrixCsv'
import './cmdbQuality.css'

type Axis='lifecycle'|'criticality'|'portfolio_technical_fit'|'portfolio_functional_fit'|'portfolio_redundancy'
type Field={key:Axis;label:string;state:'ready'|'missing'|'conflict'|'disabled';options:string[]}
type Row={ci_id:string;name:string;missing:Axis[];complete:boolean;verified:boolean;verified_at:string|null;revision:number}&Record<Axis,string|null>
type Report={schema:{revision:number;enabled:boolean;fields:Field[];can_install:boolean};total:number;complete:number;verified:number;items:Row[]}
type Props={request:<T>(path:string,init?:RequestInit)=>Promise<T>;canOpen:(id:string)=>boolean;onOpen:(id:string)=>void;canManageSchema:boolean;refreshKey:number;onBack:()=>void}
type Filter='all'|'incomplete'|'complete'|'review'|'redundancy'|'critical'
const axes:[Axis,string][]=[['lifecycle','Жизненный цикл'],['criticality','Критичность'],['portfolio_technical_fit','Техническое соответствие'],['portfolio_functional_fit','Функциональное соответствие'],['portfolio_redundancy','Дублирование функций']]
const labels:Partial<Record<Axis,Record<string,string>>>={
  lifecycle:{planned:'Планируется',active:'Эксплуатируется',maintenance:'На обслуживании',retired:'Выведена'},
  criticality:{low:'Низкая',medium:'Средняя',high:'Высокая',critical:'Критическая'}
}
const display=(row:Row,key:Axis)=>row[key]?(labels[key]?.[row[key]!]||row[key]!):'Не оценено'
const redundancy=(row:Row)=>row.portfolio_redundancy==='Возможное дублирование'||row.portfolio_redundancy==='Подтверждённое дублирование'
const pageSize=25

export default function CmdbPortfolio({request,canOpen,onOpen,canManageSchema,refreshKey,onBack}:Props){
  const [report,setReport]=useState<Report|null>(null)
  const [loading,setLoading]=useState(true)
  const [attempt,setAttempt]=useState(0)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const [busy,setBusy]=useState(false)
  const [reason,setReason]=useState('')
  const [query,setQuery]=useState('')
  const [filter,setFilter]=useState<Filter>('all')
  const [page,setPage]=useState(0)
  useEffect(()=>{
    let active=true
    setLoading(true);setError('');setReport(null);setPage(0)
    void request<Report>('/api/cmdb/portfolio').then(data=>{
      if(!active)return
      if(!Array.isArray(data?.items)||!Array.isArray(data?.schema?.fields)||data.items.some(row=>!row.ci_id.startsWith('system:')))throw new Error('Некорректный ответ отчёта')
      setReport(data)
    }).catch(err=>{if(active)setError('Не удалось загрузить портфель ИС: '+String(err))})
      .finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[request,attempt,refreshKey])
  const install=async(e:FormEvent)=>{
    e.preventDefault()
    if(!report?.schema.can_install||!canManageSchema||busy||reason.trim().length<5)return
    if(!window.confirm('Добавить только отсутствующие поля оценки? Текущие значения и обязательные поля остаются без изменений, но изменение схемы потребует повторного подтверждения паспортов.'))return
    setBusy(true);setError('');setMessage('')
    try{
      await request('/api/cmdb/classes/application/portfolio-template',{method:'POST',body:JSON.stringify({expected_revision:report.schema.revision,reason:reason.trim()})})
      setReason('');setMessage('Поля оценки добавлены. Заполните их в паспортах КЕ выбранных ИС.');setAttempt(v=>v+1)
    }catch(err){setError('Не удалось добавить поля: '+String(err))}
    finally{setBusy(false)}
  }
  const rows=useMemo(()=>(report?.items??[]).filter(row=>{
    if(filter==='incomplete'&&row.complete)return false
    if(filter==='complete'&&!row.complete)return false
    if(filter==='review'&&row.verified)return false
    if(filter==='redundancy'&&!redundancy(row))return false
    if(filter==='critical'&&!['high','critical'].includes(row.criticality||''))return false
    return (row.name+' '+row.ci_id).toLocaleLowerCase('ru').includes(query.trim().toLocaleLowerCase('ru'))
  }).sort((a,b)=>a.name.localeCompare(b.name,'ru')||a.ci_id.localeCompare(b.ci_id)),[report,filter,query])
  const pages=Math.max(1,Math.ceil(rows.length/pageSize))
  const visiblePage=Math.min(page,pages-1)
  const exportRows=()=>downloadMatrixCsv('cmdb-portfolio.csv',[
    ['ID КЕ','ИС',...axes.map(([,label])=>label),'Полнота оценки','Подтверждение КЕ','Последняя проверка','Версия КЕ'],
    ...rows.map(row=>[row.ci_id,row.name,...axes.map(([key])=>display(row,key)),row.complete?'Заполнена':'Не заполнена',row.verified?'Подтверждена':'Не подтверждена',row.verified_at||'',row.revision])
  ])
  return <section className="cmdbQualityPanel cmdbPortfolioPanel" role="region" aria-label="Ассессмент портфеля ИС" data-workspace-draft={Boolean(reason.trim())} data-workspace-save-pending={busy}>
    <div className="cmdbQualityHeading"><div><h3>Ассессмент портфеля ИС</h3><p>Пять критериев по явно заполненным паспортам КЕ. Не оценено – не означает несоответствие или отсутствие дублирования.</p></div>
      <div className="workspaceActionBar"><button type="button" disabled={busy} onClick={()=>{if(!reason.trim()||window.confirm('Не сохранять причину настройки?'))onBack()}}>К качеству CMDB</button><button type="button" disabled={loading||busy} onClick={()=>setAttempt(v=>v+1)}>Обновить портфель</button></div></div>
    {loading&&<p role="status">Загружаем портфель…</p>}
    {error&&<p role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    {report&&!loading&&<>
      {report.schema.fields.some(field=>field.state!=='ready')&&<section className="cmdbPortfolioSetup">
        <h4>Настройка критериев</h4>
        <p>Поля оценки добавляются в класс «Информационная система» только по решению администратора. Несовместимые настройки не перезаписываются.</p>
        <ul>{report.schema.fields.map(field=><li key={field.key}>{field.label}: <strong>{{ready:'доступно',missing:'не настроено',conflict:'несовместимое поле',disabled:'класс отключён'}[field.state]}</strong></li>)}</ul>
        {report.schema.can_install&&canManageSchema?<form onSubmit={install}><label>Причина настройки<input required minLength={5} maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label>
          <p className="hint">Изменение схемы потребует повторно подтвердить паспорта. Добавляемые поля необязательны, прежние значения сохраняются.</p><button className="primary" type="submit" disabled={busy||reason.trim().length<5}>{busy?'Настраиваем…':'Добавить поля оценки'}</button></form>
          :<p className="hint">{report.schema.can_install?'Для настройки войдите как администратор.':'Проверьте определение класса, несовместимые поля и лимит 30 полей.'}</p>}
      </section>}
      <div className="cmdbQualityMetrics" aria-label="Показатели портфеля ИС">
      {([['Всего ИС',report.total,'all'],['Оценка заполнена',report.complete,'complete'],['Не заполнена',report.total-report.complete,'incomplete'],['Не подтверждены КЕ',report.total-report.verified,'review']] as const).map(([label,count,key])=>
        <button key={key} type="button" aria-pressed={filter===key} onClick={()=>{setFilter(key);setQuery('');setPage(0)}}><strong>{count}</strong><span>{label}</span></button>)}</div>
      <div className="cmdbQualityFilters cmdbPortfolioFilters">
        <label>Состояние<select aria-label="Фильтр портфеля ИС" value={filter} onChange={e=>{setFilter(e.target.value as Filter);setPage(0)}}>
          <option value="all">Все ИС</option><option value="incomplete">Оценены не полностью</option><option value="complete">Оценены полностью</option><option value="review">КЕ не подтверждены</option><option value="redundancy">Отмечено дублирование</option><option value="critical">Высокая и критическая критичность</option>
        </select></label>
        <label>Поиск<input type="search" aria-label="Поиск по портфелю ИС" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="Название или ID"/></label>
      </div>
      <p className="hint">Полнота оценки и подтверждение КЕ – отдельные показатели. Проверка паспорта не доказывает технический аудит или анализ дублирования.</p>
      <div className="cmdbQualityResult"><span role="status">Найдено: {rows.length} из {report.total}</span><button type="button" disabled={!rows.length} onClick={exportRows}>Экспорт CSV ({rows.length})</button></div>
      {!rows.length?<p role="status">Нет ИС по выбранным фильтрам.</p>:<div className="cmdbQualityTableWrap" role="region" aria-label="Таблица оценки портфеля" tabIndex={0}><table className="workspaceTable cmdbQualityTable cmdbPortfolioTable">
        <thead><tr><th>ИС</th>{axes.map(([key,label])=><th key={key}>{label}</th>)}<th>Подтверждение КЕ</th></tr></thead>
        <tbody>{rows.slice(pageSize*visiblePage,pageSize*(visiblePage+1)).map(row=><tr key={row.ci_id}>
          <td>{canOpen(row.ci_id)?<button type="button" className="entityName" onClick={()=>onOpen(row.ci_id)}>{row.name}</button>:<strong>{row.name}</strong>}<small className="cmdbQualityId">{row.ci_id}</small><small>Оценено {axes.length-row.missing.length} из {axes.length}</small></td>
          {axes.map(([key])=><td key={key}>{display(row,key)}</td>)}<td>{row.verified?'Подтверждена':'Не подтверждена'}<small>{row.verified_at?new Date(row.verified_at).toLocaleDateString('ru-RU'):'Не проверялась'}</small></td>
        </tr>)}</tbody>
      </table></div>}
      {pages>1&&<div className="cmdbQualityPagination"><button type="button" disabled={!visiblePage} onClick={()=>setPage(visiblePage-1)}>Назад</button><span>Страница {visiblePage+1} из {pages}</span><button type="button" disabled={visiblePage===pages-1} onClick={()=>setPage(visiblePage+1)}>Далее</button></div>}
    </>}
  </section>
}
