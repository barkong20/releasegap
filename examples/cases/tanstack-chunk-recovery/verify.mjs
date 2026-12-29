import { chromium } from 'playwright';
import { openFixture, baselineSwitch } from './server.mjs';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const engine = process.argv.includes('--core')?'core':'baseline';
const runLabel=process.env.RELEASEGAP_EVIDENCE_RUN ?? engine; if(!/^[a-zA-Z0-9_-]+$/.test(runLabel))throw new Error('Invalid evidence run label');
const dir=path.join(import.meta.dirname, 'evidence','runs',runLabel); await mkdir(dir,{recursive:true});
const corePath=process.env.RELEASEGAP_ENTRY ?? path.resolve(import.meta.dirname,'../../../dist/index.js');
const core = engine==='core' ? await import(pathToFileURL(corePath).href) : null;
const start = (a,b,retain=false)=>engine==='core'?core.releaseGap.start({from:a,to:b,...(retain?{assets:{retain:[/^\/assets\/[a-z]+\.[a-f0-9]{12}\.js$/]}}:{})}):baselineSwitch(a,b);
const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || process.env.RELEASEGAP_CHROMIUM_PATH || undefined;
const browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const deps=JSON.parse(await readFile(path.join(import.meta.dirname,'package.json'),'utf8')).devDependencies;
const result={engine,browser:browser.version(),node:process.version,tanstack:deps['@tanstack/react-router'],tanstackCore:deps['@tanstack/router-core'],rspack:deps['@rspack/core'],source:'https://github.com/TanStack/router/issues/7633',patch:'Reporter-proposed error.name === ChunkLoadError classifier; not claimed upstream release',runs:[]};
async function capture(patch,caseName,expectation) {
  const a=await openFixture(`${patch}-A`);const b=await openFixture(`${patch}-B`);
  const run=await start(a.origin,b.origin,caseName==='retain');
  const context=await browser.newContext({viewport:{width:1024,height:690}});const page=await context.newPage();
  // Track committed documents separately from network headers for cancelled reload attempts.
  await page.addInitScript(() => { if (window===window.top && location.protocol==='http:') sessionStorage.setItem('__rg_fixture_documentStarts',String(Number(sessionStorage.getItem('__rg_fixture_documentStarts')??'0')+1)); });
  const documentStarts=()=>page.evaluate(()=>Number(sessionStorage.getItem('__rg_fixture_documentStarts')??'0'));
  const responses=[];const documents=[];const errors=[];const consoleErrors=[];const requestFailures=[];const sourceHash = async (tag,name)=>createHash('sha256').update(await readFile(path.join(import.meta.dirname,'builds',tag,'assets',name))).digest('hex');
  let report;
  try {
    page.on('response',r=>{const { pathname }=new URL(r.url()); if(new URL(r.url()).origin===run.origin){ const type=r.request().resourceType();responses.push({path:pathname,status:r.status(),resourceType:type,build:r.headers()['x-fixture-build']??null}); if(type==='document')documents.push(pathname);}});
    page.on('requestfailed',r=>{ if(new URL(r.url()).origin===run.origin)requestFailures.push({path:new URL(r.url()).pathname,resourceType:r.resourceType(),error:r.failure()?.errorText??null}); });
    page.on('pageerror',e=>errors.push(`${e.name}: ${e.message.replaceAll(run.origin,'<origin>')}`));
    page.on('console',m=>{if(m.type()==='error')consoleErrors.push(m.text().replaceAll(run.origin,'<origin>'));});
    if(caseName==='fresh-B') await run.switchTo('to');
    await page.goto(run.origin);
    await page.getByRole('heading',{name:'Home',exact:true}).waitFor();
    const loadedRelease=await page.getByTestId('release').textContent();
    const aChunk=a.files.find(s=>s.startsWith('settings.'));const bChunk=b.files.find(s=>s.startsWith('settings.'));
    assert.notEqual(aChunk,bChunk,'The two builds must differ in their real lazy chunk');
    assert.equal(responses.some(r=>r.path===`/assets/${aChunk}`||r.path===`/assets/${bChunk}`),false,'Lazy route must not have been requested yet');
    await page.screenshot({path:path.join(dir,`${caseName}-before.png`),animations:'disabled'});
    if(['stale','fixed','retain'].includes(caseName)) await run.switchTo('to');
    await page.getByRole('link',{name:'Settings'}).click();
    // Distinguish a real user-visible state, not just an HTTP result.
    const failed=page.getByRole('alert'); const loaded=page.getByRole('heading',{name:'Settings',exact:true});
    await Promise.race([failed.waitFor({timeout:7000}),loaded.waitFor({timeout:7000})]);
    const outcome=(await loaded.isVisible())?'loaded':(await failed.isVisible())?'error':'unknown';
    const finalRelease=await page.getByTestId('release').textContent();
    const loadedDocuments=await documentStarts();
    const errorName=outcome==='error'?await page.getByTestId('error-name').textContent():null;
    const errorMessage=outcome==='error'?(await page.getByTestId('error-message').textContent())?.replaceAll(run.origin,'<origin>'):null;
    const settingsRelease=outcome==='loaded'?await page.getByTestId('settings-release').textContent():null;
    report={caseName,patch,loadedRelease,finalRelease,outcome,errorName,errorMessage,settingsRelease,documents:[...documents],loadedDocuments,responses:[...responses],errors:[...errors],consoleErrors:[...consoleErrors],requestFailures:[...requestFailures],expected:expectation,oldChunk:aChunk,newChunk:bChunk,oldChunkSha256:await sourceHash(a.tag,aChunk),newChunkSha256:await sourceHash(b.tag,bChunk),routing:run.evidence()};
    await page.screenshot({path:path.join(dir,`${caseName}-after.png`),animations:'disabled'});
    result.runs.push(report);
    assert.equal(outcome,expectation,'Unexpected route outcome');
    if(caseName==='stale') {assert.equal(loadedRelease,'Release A');assert.equal(finalRelease,'Release A');assert.equal(errorName,'ChunkLoadError');assert.equal(loadedDocuments,1);assert.ok(responses.some(r=>r.path===`/assets/${aChunk}`&&r.status===404&&r.build===b.tag));
      if(engine==='core'){run.assertHealthy();}
      // Prove a real manual reload is required for recovery; preserve failure evidence before reloading.
      await page.reload(); await loaded.waitFor(); assert.equal(await page.getByTestId('settings-release').textContent(),'Settings from release B');
      report.manualRecovery={finalRelease:await page.getByTestId('release').textContent(),settingsRelease:await page.getByTestId('settings-release').textContent(),documents:[...documents],loadedDocuments:await documentStarts()};
      await page.screenshot({path:path.join(dir,'stale-manual-reload.png'),animations:'disabled'});
    }
    if(caseName==='fixed') {assert.equal(loadedRelease,'Release A');assert.equal(finalRelease,'Release B');assert.equal(settingsRelease,'Settings from release B');assert.equal(loadedDocuments,2);assert.ok(responses.some(r=>r.path===`/assets/${aChunk}`&&r.status===404&&r.build===b.tag));assert.ok(responses.some(r=>r.path===`/assets/${bChunk}`&&r.status===200&&r.build===b.tag));
      if(engine==='core') {
        // Actual application end-state is already proven. A browser may cancel redundant
        // GET document requests during reload. Require a same-phase exact successful retry;
        // never acknowledge the missing original chunk or an unexpected/mutating request.
        const before=run.evidence();
        report.routingBeforeAcknowledgement=before;
        const abortedDocumentCount=requestFailures.filter(r=>r.path==='/settings'&&r.resourceType==='document'&&r.error==='net::ERR_ABORTED').length;
        assert.ok(before.errors.length<=abortedDocumentCount, 'Unexpected harness error(s), not evidenced as canceled navigation');
        assert.ok(responses.some(r=>r.path==='/settings'&&r.resourceType==='document'&&r.status===200&&r.build===b.tag));
        for(const e of before.errors) {
          assert.equal(e.code,'CLIENT_ABORTED');
          const canceled=before.requests.find(r=>r.id===e.id); assert.ok(canceled);
          assert.equal(canceled.method,'GET'); assert.equal(canceled.phase,'to');
          const retry=before.requests.find(r=>r.id>canceled.id&&r.pathHash===canceled.pathHash&&r.method==='GET'&&r.phase==='to'&&r.status===200&&!r.error);
          assert.ok(retry,'No exact later successful retry for canceled navigation');
          run.acknowledgeClientAbort(canceled.id,retry.id);
        }
        run.assertHealthy(); report.routing=run.evidence();
      }
    }
    if(caseName==='fresh-A') {assert.equal(loadedRelease,'Release A');assert.equal(finalRelease,'Release A');assert.equal(settingsRelease,'Settings from release A');assert.equal(loadedDocuments,1);}
    if(caseName==='fresh-B') {assert.equal(loadedRelease,'Release B');assert.equal(finalRelease,'Release B');assert.equal(settingsRelease,'Settings from release B');assert.equal(loadedDocuments,1);}
    if(caseName==='retain') {assert.equal(loadedRelease,'Release A');assert.equal(finalRelease,'Release A');assert.equal(settingsRelease,'Settings from release A');assert.equal(loadedDocuments,1);assert.ok(responses.some(r=>r.path===`/assets/${aChunk}`&&r.status===200&&r.build===a.tag));if(engine==='core')run.assertHealthy();}
    console.log(`${caseName}: ${loadedRelease} -> ${finalRelease}; ${outcome}; committed documents=${loadedDocuments}; response headers=${report.documents.length}; ${errorName??settingsRelease}`);
  } catch (err) {
    if(!report)result.runs.push({caseName,patch,expected:expectation,outcome:'unknown',error:String(err).replaceAll(run.origin,'<origin>'),responses,documents,errors,consoleErrors,requestFailures,routing:run.evidence()});
    await page.screenshot({path:path.join(dir,`${caseName}-failure.png`),animations:'disabled'}).catch(()=>{}); throw err;
  } finally {
    await context.close();await run.close();await a.close();await b.close();
  }
}
try {
  await capture('original','fresh-A','loaded');
  await capture('original','fresh-B','loaded');
  await capture('original','stale','error');
  await capture('patched','fixed','loaded');
  if(engine==='core')await capture('original','retain','loaded');
  result.status='PASS (all expected outcomes observed; original stale case is an application failure)';
} catch(err) { result.status='FAIL/NOT PROVEN';result.error=String(err); process.exitCode=1;console.error(err); }
finally{await browser.close();await writeFile(path.join(dir,'result.json'),JSON.stringify(result,null,2)+'\n');}
