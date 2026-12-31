import {useEffect,useRef,useState} from 'react'

type Api=<T>(path:string,init?:RequestInit)=>Promise<T>
type Content={decision:string;rationale:string;alternatives:string;consequences:string;evidence:string}
type Ref={kind:string;id:string;scope:'registered'|'proposed'}
type Entry={audit_id:string;revision:number;content:Content;actor:string;created_at:string;affected:Ref[]}
type Ledger={decision_id:string;revision:number;status:string;published_at?:string|null;current:Entry|null;history:Entry[];affected:Ref[]}
const fields:[keyof Content,string][]=[
  ['decision','Принятое решение'],['rationale','Обоснование'],['alternatives','Рассмотренные альтернативы'],
  ['consequences','Последствия и ограничения'],['evidence','Источники и ссылки на доказательства'],
]
const empty=():Content=>({decision:'',rationale:'',alternatives:'',consequences:'',evidence:''})
const kinds:Record<string,string>={system:'ИС',vm:'Компонент / ВМ',flow:'Поток',segment:'Сетевой сегмент',nic:'Сетевой интерфейс',flow_path:'Заявленный сетевой путь',business_link:'Связь с БП',business_process:'Бизнес-процесс'}
const fmt=(date:string)=>new Date(date).toLocaleString('ru-RU')
function ReferenceList({items}:{items:Ref[]}){
  return items.length?<ul className="adrRefs">{items.map(item=><li key={item.kind+':'+item.id+':'+item.scope}>
    <strong>{kinds[item.kind]||item.kind} · {item.scope==='proposed'?'Проектируемый':'ID реестра'}</strong>
    <code>{item.id}</code>
  </li>)}</ul>:<p>Доступных идентификаторов нет.</p>
}
function Values({content}:{content:Content}){
  return <dl className="adrValues">{fields.map(([key,label])=><div key={key}><dt>{label}</dt><dd>{content[key]||'Не указано'}</dd></div>)}</dl>
}
export function DecisionAdr<D extends {id:string;revision:number;status:string}>({id,revision,editable,request,onDirtyChange,onBusyChange,onSaved}:{id:string;revision:number;editable:boolean;request:Api;onDirtyChange:(dirty:boolean)=>void;onBusyChange:(busy:boolean)=>void;onSaved:(row:D)=>void}){
  const [ledger,setLedger]=useState<Ledger|null>(null)
  const [draft,setDraft]=useState<Content>(empty)
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [attempt,retry]=useState(0)
  const active=useRef(true)
  const uri='/api/technical-decisions/'+id+'/adr'
  useEffect(()=>{
    active.current=true
    return ()=>{active.current=false;onDirtyChange(false)}
  },[onDirtyChange])
  useEffect(()=>{
    let current=true
    setLoading(true);setError('');setLedger(null)
    request<Ledger>(uri).then(value=>{
      if(!current)return
      if(value.decision_id!==id||value.revision!==revision||!Array.isArray(value.history)||!Array.isArray(value.affected))
        throw Error('Версия архитектурного решения изменилась. Обновите карточку.')
      setLedger(value);setDraft(value.current?.content||empty())
    }).catch(err=>{if(current)setError(String(err.message||err))}).finally(()=>{if(current)setLoading(false)})
    return ()=>{current=false}
  },[uri,id,revision,request,attempt])
  const dirty=!!ledger&&JSON.stringify(draft)!==JSON.stringify(ledger.current?.content||empty())
  const canReaffirm=!!ledger?.current&&ledger.current.revision!==ledger.revision
  useEffect(()=>onDirtyChange(dirty),[dirty,onDirtyChange])
  async function save(){
    if(!ledger||(!dirty&&!canReaffirm)||!draft.decision.trim()||!draft.rationale.trim()||saving)return
    setSaving(true);onBusyChange(true);setError('')
    try{
      const answer=await request<{decision:D;adr:Ledger}>(uri,{method:'PUT',body:JSON.stringify({expected_revision:revision,...draft})})
      if(!active.current)return
      if(answer.decision.id!==id||answer.adr.decision_id!==id||answer.decision.revision!==answer.adr.revision||answer.decision.revision<revision||!answer.adr.current)
        throw Error('Ответ относится к другой версии решения.')
      setLedger(answer.adr);setDraft(answer.adr.current.content);onDirtyChange(false);onSaved(answer.decision)
    }catch(err){if(active.current)setError((err as Error).message)}finally{if(active.current)setSaving(false);onBusyChange(false)}
  }
  function download(){
    if(!ledger?.current)return
    const lines=['# Архитектурное решение (ADR)','', '- ID решения: '+ledger.decision_id,
      '- Версия проекта: '+ledger.revision,'- Статус: '+ledger.status,
      '- Опубликовано: '+(ledger.published_at||'Не опубликовано'),'',
      '## Текущее обоснование', '- Версия обоснования: '+ledger.current.revision,
      '- Ответственный за запись: '+ledger.current.actor,'- Дата: '+ledger.current.created_at]
    for(const [key,label] of fields)lines.push('', '### '+label,'',ledger.current.content[key]||'Не указано')
    lines.push('','## Объекты текущего проекта')
    for(const ref of ledger.affected)lines.push('- '+(kinds[ref.kind]||ref.kind)+' · '+ref.scope+' · `'+ref.id+'`')
    lines.push('','## История обоснований')
    for(const entry of ledger.history){
      lines.push('','### Версия '+entry.revision+' · '+entry.actor+' · '+entry.created_at)
      for(const [key,label] of fields)lines.push('', '**'+label+'**',entry.content[key]||'Не указано')
      for(const ref of entry.affected)lines.push('- '+(kinds[ref.kind]||ref.kind)+' · '+ref.scope+' · `'+ref.id+'`')
    }
    lines.push('','*Документ отражает проектное решение, не подтверждение внедрения.*','')
    const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/markdown;charset=utf-8'}))
    const link=document.createElement('a');link.href=url;link.download='ADR_'+id+'_v'+ledger.revision+'.md'
    document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  return <section className="decisionAdr" aria-label="Архитектурное решение ADR">
    <h4>Архитектурное решение (ADR)</h4>
    <p>Почему выбран этот вариант, какие альтернативы были рассмотрены и на основании чего принято решение. История сохраняется отдельно от реестра.</p>
    {loading&&<p role="status">Загрузка ADR…</p>}
    {error&&<div role="alert" className="decisionError">{error}{!ledger&&<button type="button" onClick={()=>retry(v=>v+1)}>Повторить</button>}</div>}
    {ledger&&<>
      {ledger.current?<small>Обоснование версии {ledger.current.revision} · {ledger.current.actor} · {fmt(ledger.current.created_at)}{ledger.published_at?' · Опубликовано '+fmt(ledger.published_at):''}</small>:<p>Обоснование пока не оформлено.</p>}
      {editable?<form onSubmit={event=>{event.preventDefault();void save()}}>
        {fields.map(([key,label])=><label key={key}>{label}<textarea value={draft[key]} required={key==='decision'||key==='rationale'} maxLength={4000} disabled={saving} onChange={event=>setDraft({...draft,[key]:event.target.value})}/></label>)}
        <small>Источники указывайте как ссылки или номера документов без паролей и закрытых данных.</small>
        <div className="decisionActions"><button type="submit" className="primary" disabled={(!dirty&&!canReaffirm)||saving||!draft.decision.trim()||!draft.rationale.trim()}>{!dirty&&canReaffirm?'Подтвердить актуальность ADR':'Сохранить ADR'}</button><button type="button" disabled={!dirty||saving} onClick={()=>setDraft(ledger.current?.content||empty())}>Отменить правки</button></div>
      </form>:ledger.current&&<Values content={ledger.current.content}/>}
      <details className="adrHistory"><summary>Затронутые объекты текущего проекта ({ledger.affected.length})</summary><ReferenceList items={ledger.affected}/></details>
      {ledger.current&&<button type="button" disabled={saving||dirty} onClick={download}>Скачать ADR (Markdown)</button>}
      <h4>История обоснований</h4>
      {!ledger.history.length?<p>Нет записей.</p>:ledger.history.map(row=><details key={row.audit_id} className="adrHistory">
        <summary>Версия {row.revision} · {row.actor} · {fmt(row.created_at)}</summary>
        <Values content={row.content}/><small>Состав проекта при записи этой версии:</small><ReferenceList items={row.affected}/>
      </details>)}
      <small>Изменения ADR не подтверждают фактическое внедрение и не изменяют CMDB.</small>
    </>}
  </section>
}
