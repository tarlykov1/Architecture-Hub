import {useState} from 'react'
import type {Asset,Request} from './equipment'

type Props={
  assets:Asset[]
  items:{id:string;name:string}[]
  systemId:string
  initialAssetId:string
  request:Request
  onRefresh:(assets:Asset[])=>void
  onSaved:(asset:Asset)=>void
}
export function ResourceEquipmentLinks({assets,items,systemId,initialAssetId,request,onRefresh,onSaved}:Props){
  const [assetId,setAssetId]=useState(initialAssetId)
  const [changes,setChanges]=useState<Record<string,boolean>>({})
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const asset=assets.find(entry=>entry.id===assetId)
  const previous=items.filter(item=>asset?.equipment?.component_ids.includes(item.id)).map(item=>item.id)
  const dirty=Object.keys(changes).length>0
  async function refresh(){
    if(busy)return
    if(dirty&&!window.confirm('Загрузить текущие связи и отменить несохранённые изменения?'))return
    setBusy(true)
    try{
      const updated=await request<Asset[]>('/api/network-assets')
      onRefresh(updated);setChanges({});setError('')
      if(!updated.some(item=>item.id===assetId))setAssetId('')
    }catch(e){setError(String(e))}finally{setBusy(false)}
  }
  async function save(event:React.FormEvent){
    event.preventDefault()
    if(!asset||!dirty||busy)return
    setBusy(true);setError('')
    const next=items.filter(item=>changes[item.id]??previous.includes(item.id)).map(item=>item.id)
    try{
      const updated=await request<Asset>('/api/network-assets/'+assetId+'/system-links/'+systemId,{
        method:'PUT',body:JSON.stringify({previous_component_ids:previous,component_ids:next})
      })
      onSaved(updated)
    }catch(e){setError(String(e))}finally{setBusy(false)}
  }
  return <form className="detailForm" aria-label="Связи оборудования" onSubmit={save} data-workspace-draft={dirty} aria-busy={busy}>
    <label>Оборудование<select value={assetId} disabled={busy} onChange={event=>{
      if(dirty&&!window.confirm('Отменить несохранённые связи оборудования?'))return
      setChanges({});setError('');setAssetId(event.target.value)
    }}>
      <option value="">Выберите устройство</option>
      {assets.map(entry=><option key={entry.id} value={entry.id}>{entry.name}</option>)}
    </select></label>
    {asset&&<p className="hint">Отметьте компоненты этой ИС, которые используют устройство.</p>}
    {asset&&<fieldset className="resourceLinkChoices"><legend>Компоненты ИС</legend>
      {items.map(item=><label key={item.id}><input type="checkbox" checked={changes[item.id]??previous.includes(item.id)} disabled={busy} onChange={event=>{
        const next={...changes}
        if(event.target.checked===previous.includes(item.id))delete next[item.id]
        else next[item.id]=event.target.checked
        setChanges(next)
      }}/>{item.name}</label>)}
    </fieldset>}
    {!assets.length&&<p>В реестре оборудования пока нет устройств.</p>}
    {!items.length&&<p>Добавьте компонент в ИС, чтобы связать его с устройством.</p>}
    {error&&<div role="alert"><p>{error}</p><button type="button" disabled={busy} onClick={()=>void refresh()}>Обновить связи</button></div>}
    <button className="primary" disabled={!asset||!dirty||busy}>{busy?'Сохранение…':'Сохранить связи'}</button>
  </form>
}
