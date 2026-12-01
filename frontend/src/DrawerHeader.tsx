import type {ReactNode} from 'react'
import {ActionBar, ActionButton} from './ActionButton'

export function DrawerHeader({title,context,actions,onClose,closeLabel='Закрыть',busy=false}:{
  title:ReactNode; context?:ReactNode; actions?:ReactNode; onClose:()=>void; closeLabel?:string; busy?:boolean
}) {
  return <header className="drawerHeader">
    <div className="drawerHeaderTitle">
      {context&&<small className="panelKind">{context}</small>}
      <h2>{title}</h2>
    </div>
    <ActionBar>
      {actions}
      <ActionButton action="close" label={closeLabel} disabled={busy} onClick={onClose}/>
    </ActionBar>
  </header>
}
