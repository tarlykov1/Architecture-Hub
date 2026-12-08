function csvCell(value:string|number){
 const text=String(value)
 // Keep labels and roles as text when the export is opened in a spreadsheet.
 const safe=/^(?:[\t\r\n]|\s*[=+@-])/u.test(text)?"'"+text:text
 return '"'+safe.replaceAll('"','""')+'"'
}

export function downloadMatrixCsv(filename:string,rows:ReadonlyArray<ReadonlyArray<string|number>>){
 const csv='\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n'
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
 const link=document.createElement('a')
 link.href=url
 link.download=filename
 document.body.appendChild(link)
 link.click()
 link.remove()
 setTimeout(()=>URL.revokeObjectURL(url),1000)
}
