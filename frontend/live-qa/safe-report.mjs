// A public CI artifact must not contain registry data, screenshots, traces,
// arbitrary error text, URLs, credentials, or DOM snapshots. Only fixed test
// identifiers, result categories, counts and a verified public revision leave
// the runner. A missing/malformed report is a failure, never an empty pass.
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const titles = new Map([
  ['test server: navigation, viewport and deployed build revision','navigation'],
  ['test server: deployed revision is available without authentication','revision'],
  ['test server: system passport and navigation remain clickable','system-passport'],
  ['test server: component registry exposes a passport action','component-passport'],
  ['test server: overview diagram zoom controls work without blocking overlay','diagram-zoom'],
])
const projects = new Set(['desktop','mobile'])
const outcomes = new Set(['passed','failed','timedOut','skipped','interrupted'])
const shaPattern = /^[a-f0-9]{40}$/
function category(result){
  const message=(result.error?.message||'').toLowerCase()
  if(message.includes('dom readiness failed'))return 'dom-readiness'
  if(message.includes('http navigation failed')||message.includes('net::err_'))return 'navigation'
  if(result.status==='timedOut'||message.includes('timeout'))return 'timeout'
  if(result.status==='failed')return 'assertion-or-other'
  return result.status==='passed'?'none':'other'
}
function pendingTransport(result){
  const match=String(result.error?.message||'').match(/(?:^|; )AH_PENDING (\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5}),(\d{1,5});/)
  if(!match)return null
  const values=match.slice(1).map(Number)
  return Object.fromEntries(['document','script','stylesheet','other'].map((type,index)=>[type,{waitingHeaders:values[2*index],waitingBody:values[2*index+1]}]))
}
export function summarize(report, expected=''){
  if(!report||!Array.isArray(report.suites)||!report.stats)throw new Error('Invalid Live QA report')
  if(expected&&!shaPattern.test(expected))throw new Error('Invalid expected revision')
  const tests=[]
  function visit(suite){
    for(const spec of suite.specs||[]){
      const testId=titles.get(spec.title)
      if(!testId)throw new Error('Unexpected Live QA test')
      for(const test of spec.tests||[]){
        if(!projects.has(test.projectName)||!Array.isArray(test.results)||!test.results.length)throw new Error('Invalid Live QA test result')
        const results=test.results.map(result=>{
          if(!outcomes.has(result.status))throw new Error('Invalid Live QA status')
          const pending=pendingTransport(result)
          return {status:result.status,category:category(result),...(pending?{pending}:{})}
        })
        const last=test.results.at(-1)
        // On the revision test, the checked runner prints one strict SHA line.
        // Never forward arbitrary stdout or errors.
        const revision=testId==='revision'&&last.status==='passed'?
          (last.stdout||[]).map(entry=>typeof entry.text==='string'?entry.text.trim():'').map(line=>line.match(/^(?:Expected and published frontend|Published frontend \(smoke only\)): ([a-f0-9]{40})$/)?.[1]).find(Boolean)||null:null
        if(expected&&testId==='revision'&&last.status==='passed'&&revision!==expected)throw new Error('Revision evidence missing or mismatched')
        tests.push({id:testId,project:test.projectName,results,...(revision?{revision}:{})})
      }
    }
    for(const child of suite.suites||[])visit(child)
  }
  for(const suite of report.suites)visit(suite)
  const keys=new Set(tests.map(t=>t.project+':'+t.id))
  const complete=tests.length===10&&keys.size===10
  const passed=tests.filter(t=>t.results.at(-1).status==='passed').length
  const flaky=tests.filter(t=>t.results.at(-1).status==='passed'&&t.results.some(r=>r.status!=='passed')).length
  return {expectedRevision:expected||null,complete,passed,flaky,total:tests.length,tests}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    const result=summarize(JSON.parse(fs.readFileSync(process.argv[2],'utf8')),process.env.E2E_EXPECTED_REVISION||'')
    fs.writeFileSync(process.argv[3],JSON.stringify(result,null,2)+'\n')
    console.log(`Live QA: ${result.passed}/${result.total} passed; flaky=${result.flaky}; complete=${result.complete}`)
    for(const t of result.tests)console.log(`${t.project} ${t.id}: ${t.results.map(r=>r.status+'('+r.category+')'+(r.pending?' '+JSON.stringify(r.pending):'')).join(', ')}${t.revision?' revision='+t.revision:''}`)
    if(!result.complete||result.passed!==10)process.exitCode=1
  }catch{console.error('Live QA safe summary unavailable or invalid');process.exitCode=1}
}
