import type {ReactNode} from 'react'
import {withBusinessAreas,workspaceRouteUrl} from './workspaceRoutes'

export function FlowRegistryLink({id,onOpen,label,children}:{
  id:string
  onOpen?:(id:string)=>void
  label?:string
  children:ReactNode
}){
  const scope=new URLSearchParams(location.search)
  const url=new URL(withBusinessAreas(workspaceRouteUrl('flows',scope.get('system')||''),scope.getAll('area')),location.origin)
  url.searchParams.set('card',id)
  return <a href={url.pathname+url.search} aria-label={label} onClick={event=>{
    if(!onOpen||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return
    event.preventDefault()
    onOpen(id)
  }}>{children}</a>
}
