import {useEffect,useRef} from 'react'
import {DrawerHeader} from './DrawerHeader'
import CmdbRecord from './CmdbRecord'

type Props={ciId:string;name:string;canEdit:boolean;canManageSchema:boolean;
  request:<T>(path:string,init?:RequestInit)=>Promise<T>;onClose:()=>void}

export default function CmdbPassportDrawer({ciId,name,canEdit,canManageSchema,request,onClose}:Props){
  const panel=useRef<HTMLElement>(null)
  useEffect(()=>{
    const opener=document.activeElement instanceof HTMLElement?document.activeElement:null
    panel.current?.focus()
    return()=>{if(opener?.isConnected)opener.focus()}
  },[])
  const close=()=>{
    if(panel.current?.querySelector('[data-workspace-save-pending="true"]'))return
    if(panel.current?.querySelector('[data-workspace-draft="true"]')&&!window.confirm('В паспорте КЕ есть несохранённые изменения. Закрыть?'))return
    onClose()
  }
  return <div className="architectureDrawerBackdrop cmdbPassportBackdrop" onClick={close}>
    <section ref={panel} tabIndex={-1} className="architectureDrawer" role="dialog" aria-modal="true"
      aria-label={'Паспорт КЕ '+name} onClick={e=>e.stopPropagation()}
      onKeyDownCapture={e=>{
        if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return}
        if(e.key==='Tab'&&panel.current){
          const stops=Array.from(panel.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],summary,[tabindex="0"]'
          )).filter(el=>el.getClientRects().length>0)
          const first=stops[0],last=stops[stops.length-1],active=document.activeElement
          if(!first){e.preventDefault();panel.current.focus()}
          else if(e.shiftKey&&(active===first||active===panel.current)){e.preventDefault();last.focus()}
          else if(!e.shiftKey&&active===last){e.preventDefault();first.focus()}
        }
      }}>
      <DrawerHeader context="Управление конфигурационной единицей" title={name} onClose={close} closeLabel="Закрыть паспорт КЕ"/>
      <p className="hint">Данные управления КЕ и подтверждение хранятся отдельно от исходного реестра. Подтверждение КЕ не изменяет техническую достоверность или маршруты.</p>
      <CmdbRecord key={ciId} ciId={ciId} request={request} canEdit={canEdit} canManageSchema={canManageSchema}/>
    </section>
  </div>
}
