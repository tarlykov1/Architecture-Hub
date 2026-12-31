import {test} from 'node:test'
import assert from 'node:assert/strict'
import {summarize} from './safe-report.mjs'
const sha='a'.repeat(40)
const report={stats:{expected:1},suites:[{specs:[{title:'test server: deployed revision is available without authentication',tests:[{projectName:'desktop',results:[{status:'failed',error:{message:'DOM readiness failed; AH_PENDING 0,1,1,2,0,1,3,4; SECRET_REGISTRY_DATA'},attachments:[{path:'secret.png'}]},{status:'passed',stdout:[{text:'Expected and published frontend: '+sha+'\n'},{text:'SECRET_REGISTRY_DATA'}]}]}]}]}]}
test('safe summary retains only fixed result fields and validated revision',()=>{
 const result=summarize(report,sha)
 assert.equal(result.passed,1);assert.equal(result.flaky,1);assert.equal(result.complete,false)
 assert.equal(result.tests[0].revision,sha);assert.equal(result.tests[0].results[0].category,'dom-readiness')
 assert.deepEqual(result.tests[0].results[0].pending.script,{waitingHeaders:1,waitingBody:2})
 assert.doesNotMatch(JSON.stringify(result),/SECRET_REGISTRY_DATA|secret.png/)
})
test('unknown tests/projects and missing revision evidence fail closed',()=>{
 const bad=structuredClone(report);bad.suites[0].specs[0].title='SECRET_REGISTRY_DATA';assert.throws(()=>summarize(bad,sha))
 const badProject=structuredClone(report);badProject.suites[0].specs[0].tests[0].projectName='private';assert.throws(()=>summarize(badProject,sha))
 assert.throws(()=>summarize(report,'b'.repeat(40)))
 assert.throws(()=>summarize({},sha))
})
