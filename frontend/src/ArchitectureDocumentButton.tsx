import {useEffect,useRef,useState} from 'react'
import {Download} from 'lucide-react'

type Report={system_id:string;generated_at:string;fingerprint:string;markdown:string}
type Props={systemId:string;systemName:string;request:<T>(path:string,init?:RequestInit)=>Promise<T>}
export default function ArchitectureDocumentButton({systemId,systemName,request}:Props){
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const active=useRef(true)
  useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
  async function download(){
    setBusy(true);setError('')
    try{
      const data=await request<Report>('/api/systems/'+encodeURIComponent(systemId)+'/architecture-document',{cache:'no-store'})
      if(!active.current)return
      if(data.system_id!==systemId||typeof data.markdown!=='string'||!data.markdown||!/^[a-f0-9]{64}$/.test(data.fingerprint))throw new Error('Снимок ИС не соответствует запросу')
      const url=URL.createObjectURL(new Blob([data.markdown],{type:'text/markdown;charset=utf-8'}))
      const link=document.createElement('a')
      link.href=url
      link.download='ArchitectureHub_'+systemName.replace(/[^\p{L}\p{N}_-]+/gu,'_').slice(0,60)+'_'+data.fingerprint.slice(0,12)+'.md'
      document.body.appendChild(link);link.click();link.remove()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
    }catch(err){if(active.current)setError('Не удалось сформировать описание: '+(err instanceof Error?err.message:String(err)))}
    finally{if(active.current)setBusy(false)}
  }
  return <div className="workspaceActionBar" aria-label="Архитектурное описание">
    <button type="button" disabled={busy} onClick={()=>void download()}><Download size={14} aria-hidden="true"/> {busy?'Формируем описание…':'Скачать архитектурное описание (.md)'}</button>
    {error&&<p role="alert">{error}</p>}
  </div>
}
