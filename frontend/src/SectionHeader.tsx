import type {ReactNode} from 'react'

type SectionHeaderProps = {
  title: string
  views?: ReactNode
  actions?: ReactNode
  controls?: ReactNode
  className?: string
}

export function SectionHeader({title,views,actions,controls,className=''}:SectionHeaderProps){
  return <header className={['hubSectionBar','sectionHeader',className].filter(Boolean).join(' ')}>
    <h2 className="sectionTitle">{title}</h2>
    {views&&<div className="sectionViews">{views}</div>}
    {actions&&<div className="sectionActions">{actions}</div>}
    {controls&&<div className="sectionToolbar">{controls}</div>}
  </header>
}
