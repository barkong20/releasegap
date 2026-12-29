import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const root=dirname(fileURLToPath(import.meta.url));
const core=process.env.RELEASEGAP_ENTRY ?? resolve(root,'../../../dist/index.js');
const { releaseGap } = await import(pathToFileURL(core).href);
const artifact=resolve(root,'evidence','runs');
await mkdir(artifact,{recursive:true});
const note='Call on Tuesday about the sample appointment.';
const contentType={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};

async function startBuild(name) {
  const base=resolve(root,'dist',name);
  const requests=[];
  const server=createServer(async (req,res)=>{
    const pathname=new URL(req.url,'http://127.0.0.1').pathname;
    const file=resolve(base,'.'+(pathname==='/'?'/index.html':pathname));
    if(relative(base,file).startsWith('..')){res.writeHead(404).end();return}
    let status=200;
    let bytes;
    try { bytes=await readFile(file); } catch {status=404;bytes='Not found';}
    requests.push({pathname,status});
    res.writeHead(status,{'Content-Type': status===200 ? contentType[extname(file)]??'application/octet-stream' : 'text/plain','Cache-Control':'no-cache'});
    res.end(bytes);
  });
  await new Promise((ok,reject)=>server.on('error',reject).listen(0,'127.0.0.1',ok));
  return {origin:'http://127.0.0.1:'+server.address().port,requests,close:async()=>new Promise(ok=>server.close(ok))};
}
const externalBrowser=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || process.env.CHROMIUM_EXECUTABLE;
const launchOptions={headless:true,...(externalBrowser ? {executablePath:externalBrowser,args:['--no-sandbox','--disable-dev-shm-usage']}: {})};
const browser=await chromium.launch(launchOptions);
const results=[];
try{
for (const scenario of [
  {name:'fresh-control',variant:'broken',switch:true,fresh:true},
  {name:'stale-broken',variant:'broken',switch:true,expectReload:true,lost:true},
  {name:'stale-fixed',variant:'fixed',switch:true,expectReload:true,lost:false},
  {name:'stale-retained',variant:'broken',switch:true,retain:true},
]){
  const from=await startBuild(scenario.variant+'-A'), to=await startBuild(scenario.variant+'-B');
  const run=await releaseGap.start({from:from.origin,to:to.origin,...(scenario.retain?{assets:{retain:[/^\/assets\/settings-[A-Za-z0-9_-]+\.js$/]}}:{})});
  const context=await browser.newContext({viewport:{width:960,height:860}});
  let page=await context.newPage();
  let navigations=0;
  const jsErrors=[];
  page.on('framenavigated',f=>{if(f===page.mainFrame())navigations++;});
  page.on('pageerror',e=>jsErrors.push(e.message));
  try {
    await page.goto(run.origin);
    await page.locator('#version').filter({hasText:scenario.variant+'-A'}).waitFor();
    await page.locator('#draft').fill(note);
    const aChunk=(await readdir(resolve(root,'dist',scenario.variant+'-A','assets'))).find(n=>n.startsWith('settings-'));
    const bChunk=(await readdir(resolve(root,'dist',scenario.variant+'-B','assets'))).find(n=>n.startsWith('settings-'));
    assert.notEqual(aChunk,bChunk);
    assert(!from.requests.some(r=>r.pathname.endsWith(aChunk)),'lazy chunk must not have loaded before switch');
    await page.screenshot({path:resolve(artifact,scenario.name+'-before.png')});
    run.switchTo('to');
    if(scenario.fresh){
      await page.reload();
      await page.locator('#version').filter({hasText:scenario.variant+'-B'}).waitFor();
      await page.locator('#draft').fill(note);
    }
    const navBefore=navigations;
    const currentBefore=await page.locator('#version').innerText();
    await page.getByRole('button',{name:'Open settings'}).click();
    if(scenario.expectReload){
      await page.locator('#version').filter({hasText:scenario.variant+'-B'}).waitFor();
    }
    if(!scenario.lost) await page.locator('#overlay').waitFor({state:'visible'});
    // Make sure the document, entry bundle and lazy settings requests have completed.
    await page.waitForLoadState('networkidle');
    const final={
      build:await page.locator('#version').innerText(),
      settingsOpen:await page.locator('#overlay').isVisible(),
      draft:await page.locator('#draft').inputValue(),
      navigationCount:navigations-navBefore,
      settingsCopy:await page.locator('#overlay-copy').innerText()
    };
    await page.screenshot({path:resolve(artifact,scenario.name+'-after.png')});
    const oldMissing=to.requests.some(r=>r.pathname.endsWith(aChunk)&&r.status===404);
    const oldFromServed=from.requests.some(r=>r.pathname.endsWith(aChunk)&&r.status===200);
    const newToServed=to.requests.some(r=>r.pathname.endsWith(bChunk)&&r.status===200);
    const expectedHealthy=!scenario.lost;
    assert.equal(final.settingsOpen && final.draft===note,expectedHealthy,'same user contract for every scenario');
    assert.equal(final.settingsOpen,expectedHealthy);
    assert.equal(final.draft,expectedHealthy?note:"");
    assert.deepEqual(jsErrors,[]);
    assert.equal(final.navigationCount,scenario.expectReload?1:0);
    assert.equal(oldMissing,!scenario.fresh);
    assert.equal(oldFromServed,Boolean(scenario.retain));
    assert.equal(newToServed,Boolean(scenario.fresh||scenario.variant==='fixed'));
    run.assertHealthy();
    const evidence=run.evidence();
    assert.equal(evidence.outcome,'observed');
    assert.equal(evidence.errors.length,0);
    if(scenario.variant==='fixed'){
      // The recovery token is one-shot: a user-requested subsequent refresh does not reopen settings.
      await page.reload();
      await page.locator('#version').filter({hasText:'fixed-B'}).waitFor();
      assert.equal(await page.locator('#overlay').isVisible(),false);
      assert.equal(await page.locator('#draft').inputValue(),'');
    }
    results.push({scenario:scenario.name,contractPassed:expectedHealthy,initialBuild:currentBefore,final,oldChunk:aChunk,newChunk:bChunk,oldChunk404InB:oldMissing,oldChunk200InA:oldFromServed,newChunk200InB:newToServed,jsErrors,evidence});
    console.log(scenario.name,expectedHealthy?'PASS':'EXPECTED PRODUCT FAILURE',JSON.stringify(final), 'old chunk 404:', oldMissing,'harness:',evidence.outcome);
  }finally{
    await context.close();await run.close();await from.close();await to.close();
  }
}
await writeFile(resolve(artifact,'results.json'),JSON.stringify({browser:browser.version(),vite:JSON.parse(await readFile(resolve(root,'package.json'),'utf8')).devDependencies.vite,results},null,2));
}finally{await browser.close();}
