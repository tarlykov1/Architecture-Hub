import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {checkedAssetManifest,verifyAssetBytes,verifyPublishedAssets,safeTransportDiagnostic} from './static-integrity.mjs'
const entry=(path,value)=>({path,bytes:Buffer.byteLength(value),sha256:createHash('sha256').update(value).digest('hex')})
const js='x'.repeat(2200), css='body{}', assets=[entry('/assets/index-a.js',js),entry('/assets/index-b.css',css)]
const revision='a'.repeat(40),info={revision,builtAt:'2026-12-30T00:00:00Z',assets}
const env={TARGET_URL:'https://test.web-tie.ru/',E2E_EXPECTED_REVISION:revision,GITHUB_EVENT_NAME:'workflow_run'}
const mock=overrides=>url=>Buffer.from(overrides[new URL(url).pathname]??({'/build-info.json':JSON.stringify(info),'/':'<script src="/assets/index-a.js"></script><link href="/assets/index-b.css">','/assets/index-a.js':js,'/assets/index-b.css':css})[new URL(url).pathname])
test('verifies complete assets, including a small valid stylesheet',()=>assert.equal(verifyPublishedAssets(env,mock({}),()=>{}),2))
test('rejects a partial HTTP 200 JavaScript body above the old 1024-byte limit',()=>assert.throws(()=>verifyPublishedAssets(env,mock({'/assets/index-a.js':js.slice(0,2000)}),()=>{}),/expected 2200 bytes, got 2000/))
test('rejects corrupt equal-length bytes',()=>assert.throws(()=>verifyAssetBytes(assets[0],Buffer.from('y'.repeat(js.length))),/SHA-256 mismatch/))
test('rejects mixed HTML and build revisions',()=>assert.throws(()=>verifyPublishedAssets(env,mock({'/':'<script src="/assets/old.js"></script><link href="/assets/index-b.css">'}),()=>{}),/different build/))
test('rejects an asset from another origin, duplicates, or missing manifest',()=>{
 for(const a of [undefined,[...assets,assets[0]],[...assets,{...assets[0],path:'//evil.test/assets/x.js'}]])assert.throws(()=>checkedAssetManifest({assets:a}),/manifest/)
})

test('safe diagnostics distinguish partial HTTP 200 body and never publish raw stderr',()=>{
 const result=safeTransportDiagnostic('curl: private host with credentials\nAH_TRANSPORT 200 2 16098 0.001 0.020 0.050 0.060 35.002\n',28)
 assert.match(result,/curl exit=28; HTTP=200; HTTP version=2; bytes=16098/)
 assert.match(result,/TLS=0.050s; first byte=0.060s; total=35.002s/)
 assert.doesNotMatch(result,/private|credentials/)
 assert.equal(safeTransportDiagnostic('private host: failed',6),'curl exit=6; transport counters unavailable')
})
