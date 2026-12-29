// Reuse the historical case source with an independently pinned newer Router
// profile. Never overwrite the historical lockfile or the verified evidence.
import { cp, mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
const root=import.meta.dirname;
const scratch=await mkdtemp(join(tmpdir(),'releasegap-tanstack-current-'));
const npm=process.platform==='win32'?'npm.cmd':'npm';
const env={...process.env, RELEASEGAP_ENTRY:resolve(root,'../../../dist/index.js'), RELEASEGAP_EVIDENCE_RUN:'current'};
const run=(args)=>{
  const result=spawnSync(npm,args,{cwd:scratch,env,stdio:'inherit'});
  if(result.status!==0) throw new Error('Current Router case failed: '+args.join(' '));
};
try {
  for(const name of ['src','build.mjs','server.mjs','verify.mjs','proposed-classifier-loader.cjs']) await cp(join(root,name),join(scratch,name),{recursive:true});
  for(const name of ['package.json','package-lock.json']) await cp(join(root,'current-profile',name),join(scratch,name));
  run(['ci','--ignore-scripts','--no-audit','--no-fund']);
  run(['run','build']);
  run(['test','--','--core']);
  await mkdir(join(root,'evidence','runs'),{recursive:true});
  await cp(join(scratch,'evidence','runs','current'),join(root,'evidence','runs','current-profile'),{recursive:true});
  console.log('Current-profile result: evidence/runs/current-profile/result.json');
} finally { await rm(scratch,{recursive:true,force:true}); }
