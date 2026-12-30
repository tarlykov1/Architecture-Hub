import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {checkPublishedBuild,expectedReleaseRevision} from './release-revision.mjs'

/** All checked paths are same-origin emitted JS/CSS, never arbitrary URLs. */
export function checkedAssetManifest(info){
  const assets=info?.assets
  if(!Array.isArray(assets)||assets.length===0||assets.length>200)throw Error('Missing or invalid static asset manifest')
  const paths=new Set()
  for(const entry of assets){
    if(!entry||!/^\/assets\/[A-Za-z0-9._-]+\.(js|css)$/.test(entry.path)||
       !Number.isSafeInteger(entry.bytes)||entry.bytes<1||entry.bytes>32*1024*1024||
       !/^[a-f0-9]{64}$/.test(entry.sha256)||paths.has(entry.path))throw Error('Invalid static asset manifest entry')
    paths.add(entry.path)
  }
  if(!assets.some(a=>a.path.endsWith('.js'))||!assets.some(a=>a.path.endsWith('.css')))throw Error('Manifest must contain JS and CSS')
  return assets
}

export function verifyAssetBytes(entry,body){
  if(body.length!==entry.bytes)throw Error(`${entry.path}: expected ${entry.bytes} bytes, got ${body.length}`)
  if(createHash('sha256').update(body).digest('hex')!==entry.sha256)throw Error(`${entry.path}: SHA-256 mismatch (${body.length} bytes)`)
}

function curl(url){
  return execFileSync('curl',['--fail','--silent','--show-error','--compressed','--connect-timeout','10','--max-time','35','--retry','1','-H','Cache-Control: no-cache',url],{maxBuffer:36*1024*1024})
}
export function verifyPublishedAssets(env=process.env, download=curl, log=console.log){
  const origin=new URL(env.TARGET_URL||'https://test.web-tie.ru')
  if(origin.protocol!=='https:'||origin.username||origin.password)throw Error('Expected HTTPS target')
  const expected=expectedReleaseRevision(env)
  const info=JSON.parse(download(new URL('/build-info.json',origin).href))
  const revision=checkPublishedBuild(info,expected)
  const assets=checkedAssetManifest(info)
  const html=download(origin.href).toString('utf8')
  const referenced=[...new Set(html.match(/\/assets\/[A-Za-z0-9._-]+\.(?:js|css)/g)||[])]
  if(!referenced.some(a=>a.endsWith('.js'))||!referenced.some(a=>a.endsWith('.css')))throw Error('Published HTML does not reference JS and CSS')
  for(const path of referenced)if(!assets.some(a=>a.path===path))throw Error(`${path}: HTML references a different build`)
  for(const entry of assets){
    const body=download(new URL(entry.path,origin).href)
    verifyAssetBytes(entry,body)
    log(`Verified ${entry.path}: ${body.length} bytes`)
  }
  // Detect a second deploy racing the diagnostic; do not report mixed revisions as PASS.
  const after=JSON.parse(download(new URL('/build-info.json',origin).href))
  checkPublishedBuild(after,revision)
  if(JSON.stringify(checkedAssetManifest(after))!==JSON.stringify(assets))throw Error('Static asset manifest changed during verification')
  log(`Static asset integrity: PASS (${assets.length}; ${revision})`)
  return assets.length
}

export function verifyLocalAssets(directory,log=console.log){
  const info=JSON.parse(readFileSync(resolve(directory,'build-info.json'),'utf8'))
  const assets=checkedAssetManifest(info)
  for(const entry of assets){
    verifyAssetBytes(entry,readFileSync(resolve(directory,entry.path.slice(1))))
    log(`Verified local ${entry.path}: ${entry.bytes} bytes`)
  }
  return assets.length
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{
    if(process.argv[2]==='--local')verifyLocalAssets(process.argv[3]||'dist')
    else verifyPublishedAssets()
  }catch(error){console.error(`Static asset integrity: FAIL — ${error.message}`);process.exitCode=1}
}
