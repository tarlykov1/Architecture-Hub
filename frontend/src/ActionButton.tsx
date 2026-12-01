import type {ButtonHTMLAttributes, ReactNode} from 'react'
import {ArrowDownLeft, ArrowUp, ArrowUpRight, Download, Link2, Maximize2, Minimize2, Pencil, Plus, RefreshCw, Save, Trash2, X} from 'lucide-react'

const icons = {add:Plus, edit:Pencil, save:Save, remove:Trash2, close:X, refresh:RefreshCw,
  download:Download, link:Link2, expand:Maximize2, collapse:Minimize2, incoming:ArrowDownLeft, outgoing:ArrowUpRight, top:ArrowUp}

type ActionProps = {
  action:keyof typeof icons
  label:string
}

export function ActionIcon({action,label}:ActionProps) {
  const Icon=icons[action]
  return <><Icon size={16} aria-hidden="true"/><span className="actionTooltip" aria-hidden="true">{label}</span></>
}

export function ActionButton({action,label,type='button',className='',...props}:
  ActionProps & Omit<ButtonHTMLAttributes<HTMLButtonElement>,'children'|'aria-label'>) {
  return <button {...props} type={type} aria-label={label} className={['actionButton',className].filter(Boolean).join(' ')}>
    <ActionIcon action={action} label={label}/>
  </button>
}

export function ActionBar({children,label='Действия'}:{children:ReactNode;label?:string}) {
  return <div className="actionBar" role="group" aria-label={label}>{children}</div>
}
