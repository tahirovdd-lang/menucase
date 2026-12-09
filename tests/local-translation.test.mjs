import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

test('private subprocess protocol, single concurrency, readiness and result mapping',async t=>{
  const root=await mkdtemp(join(tmpdir(),'menucase-translator-'));
  const translator=join(root,'translator');
  const bin=join(translator,'venv','bin');
  await mkdir(bin,{recursive:true});
  const previous=process.env.MENUCASE_DATA_DIR;
  process.env.MENUCASE_DATA_DIR=root;
  t.after(async()=>{
    if(previous===undefined) delete process.env.MENUCASE_DATA_DIR;
    else process.env.MENUCASE_DATA_DIR=previous;
    await rm(root,{recursive:true,force:true});
  });
  const module=await import('../local-translation.mjs');
  assert.equal(module.ready(),false);
  await writeFile(join(translator,'ready-madlad-v1'),'ready\n');
  await writeFile(join(translator,'madlad400-3b-mt-q2_k.gguf'),'mock');
  await writeFile(join(bin,'python'), `#!/usr/bin/env node
const rl=require('node:readline').createInterface({input:process.stdin});
let count=0;
rl.on('line',line=>{
 const job=JSON.parse(line);count++;
 setTimeout(()=>{
   job.texts.forEach((text,index)=>console.log(JSON.stringify({request:job.request,index,value:count===1?(index?'Fresh salad':'Salad'):'Soup '+count})));
   console.log(JSON.stringify({request:job.request,done:true}));
 },100);
});
`,{mode:0o755});
  t.after(()=>module.stop());
  assert.equal(module.ready(),true);
  const pending=module.translate(['Салат','Свежий салат'],'en');
  assert.equal(module.busy(),true);
  assert.deepEqual(await module.translate(['Суп'],'en'),[]);
  assert.deepEqual(await pending,['Salad','Fresh salad']);
  assert.equal(module.busy(),false);
  assert.deepEqual(await module.translate(['Суп'],'en'),['Soup 2']);
  module.stop();
});

