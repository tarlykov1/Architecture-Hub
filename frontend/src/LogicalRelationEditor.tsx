import {useEffect,useRef,useState,type FormEvent} from 'react'
import {DrawerHeader} from './DrawerHeader'
import {workspaceTraversalAccepted} from './workspaceHistory'

export type LogicalRelationInput = {source_id:string;target_id:string;kind:string;description:string}
export type LogicalRelation = LogicalRelationInput & {id:string}
export const editableLogicalRelation=(kind:string)=>kind==='depends_on'||kind==='integrates_with'

export function LogicalRelationEditor({relation,focus,systems,onSave,onClose}:{
 relation?:LogicalRelation;focus:string;systems:{id:string;name:string;kind:string}[];
 onSave:(draft:LogicalRelationInput,id?:string)=>Promise<void>;onClose:()=>void
}){
 const choices=systems.filter(s=>s.kind==='system')
 const [initial]=useState<LogicalRelationInput>(()=>relation?{source_id:relation.source_id,target_id:relation.target_id,kind:relation.kind,description:relation.description||''}:{
  source_id:choices.some(s=>s.id===focus)?focus:'',target_id:'',kind:'depends_on',description:''
 })
 const [draft,setDraft]=useState(initial)
 const [busy,setBusy]=useState(false)
 const [error,setError]=useState('')
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
  const node=dialog.current
  node?.showModal()
  return ()=>node?.close()
 },[])
 useEffect(()=>{
  window.addEventListener(workspaceTraversalAccepted,onClose)
  return ()=>window.removeEventListener(workspaceTraversalAccepted,onClose)
 },[onClose])
 const same=draft.source_id!==''&&draft.source_id===draft.target_id
 const source=choices.find(s=>s.id===draft.source_id),target=choices.find(s=>s.id===draft.target_id)
 const changed=Object.keys(initial).some(key=>draft[key as keyof LogicalRelationInput]!==initial[key as keyof LogicalRelationInput])
 const close=()=>{if(!busy&&(!changed||window.confirm('Закрыть без сохранения изменений связи?')))onClose()}
 async function save(event:FormEvent){
  event.preventDefault()
  if(!source||!target||same||busy)return
  setError('');setBusy(true)
  try{await onSave(draft,relation?.id);onClose()}
  catch(e){setError(e instanceof Error?e.message:String(e));setBusy(false)}
 }
 const title=relation?'Изменить логическую связь':'Создать логическую связь'
 return <dialog ref={dialog} aria-label={title} className="logicalRelationEditor" data-workspace-draft={changed} data-workspace-save-pending={busy} onCancel={event=>{event.preventDefault();close()}}>
  <DrawerHeader title={title} context="Логические связи" onClose={close} busy={busy}/>
  <form className="detailForm" onSubmit={save}>
   <label>ИС-источник<select required disabled={busy} value={draft.source_id} onChange={e=>setDraft({...draft,source_id:e.target.value})}>
    <option value="">Выбрать систему</option>{choices.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
   </select></label>
   <label>Тип связи<select disabled={busy} value={draft.kind} onChange={e=>setDraft({...draft,kind:e.target.value})}>
    <option value="depends_on">Зависит от</option><option value="integrates_with">Интеграция</option>
   </select></label>
   <label>Целевая ИС<select required disabled={busy} value={draft.target_id} onChange={e=>setDraft({...draft,target_id:e.target.value})}>
    <option value="">Выбрать систему</option>{choices.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
   </select></label>
   <button type="button" disabled={busy||!source||!target||same} onClick={()=>setDraft({...draft,source_id:draft.target_id,target_id:draft.source_id})}>Развернуть направление</button>
   <label>Комментарий<textarea disabled={busy} maxLength={4000} value={draft.description} onChange={e=>setDraft({...draft,description:e.target.value})}/></label>
   {same?<p role="alert">Выбери две разные системы.</p>:source&&target&&<p role="status">
    {draft.kind==='depends_on'?`«${source.name}» зависит от «${target.name}»`:`Интеграция: «${source.name}» → «${target.name}»`}
   </p>}
   {error&&<p role="alert">{error}</p>}
   <button type="submit" className="primary" disabled={busy||same||!source||!target||(!!relation&&!changed)}>{busy?'Сохранение…':'Сохранить связь'}</button>
  </form>
 </dialog>
}
