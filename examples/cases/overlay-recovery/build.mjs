import { spawnSync } from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
const outputs = ['broken-A','broken-B','fixed-A','fixed-B'];
for (const out of outputs) {
  const preserve=out.startsWith('fixed');
  const run=spawnSync(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir','dist/'+out,'--emptyOutDir'],{
    stdio:'inherit',env:{...process.env,VITE_RELEASE:out,VITE_PRESERVE:String(preserve)}
  });
  if(run.status!==0) process.exit(run.status ?? 1);
}
for (const out of outputs) {
  const assets=await readdir('dist/'+out+'/assets');
  const main=assets.find(n=>n.startsWith('index-')&&n.endsWith('.js'));
  const source=await readFile('dist/'+out+'/assets/'+main,'utf8');
  if (!source.includes('vite:preloadError')) throw Error('Expected production preload event handler and helper');
  console.log(out,assets.join(', '));
}
