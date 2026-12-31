type AttributeRef={attribute_id:string}

/** A field may be linked to multiple contexts; count field IDs, not uses. */
export function FlowContextCount({all,selected}:{all:ReadonlyArray<AttributeRef>;selected:ReadonlyArray<AttributeRef>}){
 const distinct=(rows:ReadonlyArray<AttributeRef>)=>new Set(rows.map(row=>row.attribute_id)).size
 return <output aria-label="Уникальные атрибуты выбранного контекста" className="flowContextUniqueCount">
  {distinct(selected)} из {distinct(all)} уникальных атрибутов
 </output>
}
