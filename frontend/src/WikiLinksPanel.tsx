import {useEffect,useRef,useState} from 'react'

type EntityType='system'|'component'|'flow'|'segment'
type WikiLink={id:string;wiki_page_id:number;title:string;url:string|null;wiki_path:string;entity_type:EntityType;entity_id:string}
type WikiPage={id:number;title:string;url:string;path:string;locale?:string;wiki_path?:string}
type Props={entityType:EntityType;entityId:string;entityName:string;configured:boolean;publicUrl:string;canEdit:boolean;request:<T>(path:string,init?:RequestInit)=>Promise<T>}
function safeLink(value:string|null|undefined,base:string){
  if(!value||!base)return ''
  try{
    const url=new URL(value),origin=new URL(base)
    if(!['http:','https:'].includes(url.protocol)||url.origin!==origin.origin||url.username||url.password)return ''
    return url.href
  }catch{return ''}
}

export default function WikiLinksPanel({entityType,entityId,entityName,configured,publicUrl,canEdit,request}:Props){
  const [links,setLinks]=useState<WikiLink[]>([])
  const [pages,setPages]=useState<WikiPage[]>([])
  const [query,setQuery]=useState('')
  const [busy,setBusy]=useState(true)
  const [loaded,setLoaded]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  const active=useRef(true)
  const operation=useRef(0)
  const params='entity_type='+encodeURIComponent(entityType)+'&entity_id='+encodeURIComponent(entityId)
  const path='/api/knowledge/links?'+params
  function matching(rows:WikiLink[]){
    if(!Array.isArray(rows)||rows.some(row=>row.entity_type!==entityType||row.entity_id!==entityId))throw new Error('Ответ относится к другому объекту')
    return rows
  }
  useEffect(()=>{
    active.current=true
    const generation=++operation.current
    setBusy(true);setLoaded(false);setLinks([]);setPages([]);setError('');setMessage('')
    void request<WikiLink[]>(path,{cache:'no-store'}).then(rows=>{
      if(active.current&&generation===operation.current){setLinks(matching(rows));setLoaded(true)}
    }).catch(err=>{if(active.current&&generation===operation.current)setError('Не удалось загрузить документацию: '+String(err))})
      .finally(()=>{if(active.current&&generation===operation.current)setBusy(false)})
    return ()=>{active.current=false;operation.current++}
  },[path,request,attempt])
  async function run(action:(generation:number)=>Promise<void>){
    if(busy)return
    const generation=++operation.current
    setBusy(true);setError('');setMessage('')
    try{await action(generation)}
    catch(err){if(active.current&&generation===operation.current)setError(String(err instanceof Error?err.message:err))}
    finally{if(active.current&&generation===operation.current)setBusy(false)}
  }
  const current=(generation:number)=>active.current&&generation===operation.current
  async function search(){
    if(!configured)return
    setPages([])
    await run(async generation=>{
      const result=await request<WikiPage[]>('/api/knowledge/pages?query='+encodeURIComponent(query))
      if(!Array.isArray(result)||result.some(page=>!page||typeof page.id!=='number'||typeof page.title!=='string'||typeof page.path!=='string'))throw new Error('Wiki.js вернула некорректный список статей')
      if(current(generation)){setPages(result);setMessage(result.length?'Найдено: '+result.length:'Статьи не найдены')}
    })
  }
  async function attach(page:WikiPage){
    if(!canEdit||!loaded||!configured||links.some(link=>link.wiki_page_id===page.id))return
    await run(async generation=>{
      await request('/api/knowledge/links',{method:'POST',body:JSON.stringify({
        entity_type:entityType,entity_id:entityId,wiki_page_id:page.id,wiki_path:page.wiki_path||[page.locale,page.path].filter(Boolean).join('/'),title:page.title,relation_type:'documentation'
      })})
      const rows=matching(await request<WikiLink[]>(path,{cache:'no-store'}))
      if(current(generation)){setLinks(rows);setMessage('Статья привязана')}
    })
  }
  async function remove(link:WikiLink){
    if(!canEdit||!loaded||!window.confirm('Убрать связь «'+link.title+'» с объектом «'+entityName+'»? Сама статья останется в Wiki.js.'))return
    await run(async generation=>{
      await request('/api/knowledge/links/'+encodeURIComponent(link.id)+'?'+params,{method:'DELETE'})
      if(current(generation)){setLinks(rows=>rows.filter(row=>row.id!==link.id));setMessage('Связь удалена')}
    })
  }
  return <section className="knowledgePanel" aria-label="Документация Wiki.js">
    <div className="knowledgeHeading"><h3>Документация</h3>{loaded&&<span className="knowledgeCount">{links.length}</span>}</div>
    <p className="knowledgeIntro">Статьи хранятся в Wiki.js. Привязка относится только к выбранному объекту.</p>
    {!configured&&<p role="status">Поиск Wiki.js не подключён. Сохранённые ссылки доступны в реестре.</p>}
    {busy&&!loaded&&<p role="status">Загружаем связанные статьи…</p>}
    {loaded&&links.map(link=>{
      const href=safeLink(link.url,publicUrl)
      return <div key={link.id} className="inspectorItem">{href?<a className="knowledgeArticleLink" href={href} target="_blank" rel="noopener noreferrer">{link.title} ↗</a>:<strong>{link.title} · ссылка недоступна</strong>}
        {canEdit&&<button type="button" className="knowledgeUnlink" disabled={busy} onClick={()=>void remove(link)}>Убрать связь</button>}</div>
    })}
    {loaded&&!links.length&&<p>Связанных статей пока нет.</p>}
    {loaded&&configured&&<><div className="knowledgeHeading"><h3>Найти статью</h3></div>
      {canEdit&&safeLink(publicUrl,publicUrl)&&<a className="knowledgeCreate" href={publicUrl} target="_blank" rel="noopener noreferrer">+ Новая статья в Wiki.js ↗</a>}
      <input aria-label="Поиск статей Wiki.js" value={query} disabled={busy} onChange={event=>{setQuery(event.target.value);setPages([])}} placeholder="Поиск по названию или пути" className="knowledgeSearch"/>
      <button type="button" disabled={busy} onClick={()=>void search()}>{busy?'Подождите…':'Найти в Wiki.js'}</button>
      {pages.filter(page=>!links.some(link=>link.wiki_page_id===page.id)).map(page=><div key={page.id} className="inspectorItem knowledgeSearchResult">
        <div><strong>{page.title}</strong><small>{page.path}</small></div>
        {canEdit&&<button type="button" disabled={busy} onClick={()=>void attach(page)}>+ Связать</button>}
      </div>)}
    </>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">{error}</p>}
    {!busy&&<button type="button" onClick={()=>setAttempt(value=>value+1)}>Обновить ссылки</button>}
  </section>
}

export function WikiLinksDisclosure(props:Props){
  const [open,setOpen]=useState(false)
  return <div className="wikiLinksDisclosure"><button type="button" aria-expanded={open} onClick={()=>setOpen(value=>!value)}>{open?'Скрыть документацию':'Документация Wiki.js'}</button>{open&&<WikiLinksPanel {...props}/>}</div>
}
