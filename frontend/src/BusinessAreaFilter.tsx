import type {Dispatch, SetStateAction} from 'react'

type Area = {id:string; name:string; color?:string}

export function processInBusinessAreas(process:{id:string; category_id?:string}, areaIds:string[]) {
  return !areaIds.length || areaIds.includes('business:'+process.category_id) ||
    areaIds.includes('business:process:'+process.id)
}

export function BusinessAreaFilter({areas, selected, onChange, disabled=false}:{
  areas:Area[]; selected:string[]; onChange:Dispatch<SetStateAction<string[]>>; disabled?:boolean
}) {
  if (!areas.length) return null
  return <div className="businessAreaFilter" role="group" aria-label="Выбор бизнес-областей">
    <strong>Бизнес-области</strong>
    <button type="button" disabled={disabled} aria-pressed={!selected.length} onClick={()=>onChange([])}>Все области</button>
    {areas.map(area=><button key={area.id} type="button" disabled={disabled}
      aria-pressed={selected.includes(area.id)}
      onClick={()=>onChange(previous=>previous.includes(area.id)?previous.filter(id=>id!==area.id):[...previous,area.id])}>
      {area.color&&<i className="areaColorKey" aria-hidden="true" style={{backgroundColor:area.color}}/>}{area.name}
    </button>)}
  </div>
}
