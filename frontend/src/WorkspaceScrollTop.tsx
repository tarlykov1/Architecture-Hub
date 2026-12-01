import {useEffect, useState, type RefObject} from 'react'
import {ActionButton} from './ActionButton'

const scrollSurfaces = [
  '.systemsTableWrap', '.registryScroll', '.networkTableWrap', '.businessMatrixScroll',
  '.architectureRegistryTableWrap', '.equipmentWorkspace', '.equipmentTableScroll',
  '.incidentWorkspace', '.decisionWorkspace', '.decisionTable', '.knowledgeWorkspace', '.infraPanel',
].join(',')

export function WorkspaceScrollTop({workspace}:{workspace:RefObject<HTMLElement|null>}) {
  const [target,setTarget]=useState<HTMLElement|null>(null)

  useEffect(()=>{
    const main=workspace.current
    if(!main)return
    function update(event:Event) {
      const element=event.target
      if(!(element instanceof HTMLElement)||element!==main&&!element.matches(scrollSurfaces))return
      if(element.closest('[aria-modal="true"],.registrySelection,.decisionSide'))return
      setTarget(current=>element.scrollTop>240?element:current===element?null:current)
    }
    main.addEventListener('scroll',update,true)
    return ()=>main.removeEventListener('scroll',update,true)
  },[workspace])

  if(!target||!workspace.current?.contains(target))return null
  return <ActionButton action="top" label="Вернуться наверх" className="workspaceScrollTop" onClick={()=>{
    workspace.current?.focus({preventScroll:true})
    target.scrollTop=0
    setTarget(null)
  }}/>
}
