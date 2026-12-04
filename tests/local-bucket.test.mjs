import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalBucket} from '../local-bucket.mjs';
import {app} from '../server.mjs';

test('real filesystem: long translation job keys, legacy files, listing and conditional writes',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'menucase-storage-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const bucket=await createLocalBucket(directory);
  const legacy='restaurant/the-mohon';
  const content=Buffer.from(JSON.stringify({slug:'the-mohon',name:'Existing restaurant'}));
  await writeFile(join(directory,Buffer.from(legacy).toString('hex')+'.json'),
    JSON.stringify({content:content.toString('base64'),etag:'legacy'}));
  assert.equal((await (await bucket.get(legacy)).json()).name,'Existing restaurant');
  const key='translation-job/the-mohon/00000000-0000-4000-8000-000000000001/'+ 'f'.repeat(64);
  const oldName=Buffer.from(key).toString('hex')+'.json';
  assert.ok(oldName.length>255);
  // Reproduce the previous production failure on an actual filesystem.
  await assert.rejects(writeFile(join(directory,oldName),'old implementation'),{code:'ENAMETOOLONG'});
  const created=await bucket.put(key,JSON.stringify({attempt:0}),{onlyIf:{etagDoesNotMatch:'*'}});
  assert.ok(created?.etag);
  assert.equal(await bucket.put(key,'{}',{onlyIf:{etagDoesNotMatch:'*'}}),null);
  assert.deepEqual((await bucket.list({prefix:'translation-job/'})).objects,[{key}]);
  const reopened=await createLocalBucket(directory);
  assert.deepEqual(await (await reopened.get(key)).json(),{attempt:0});
  assert.equal(await reopened.put(key,'{}',{onlyIf:{etagMatches:'wrong'}}),null);
  await reopened.put(key,JSON.stringify({attempt:1}),{onlyIf:{etagMatches:created.etag}});
  assert.deepEqual(await (await reopened.get(key)).json(),{attempt:1});
  const nearLimit='k'.repeat(125);
  await reopened.put(nearLimit,'{}');
  assert.ok((await readdir(directory)).every(name=>name.length<=255));
  await reopened.delete(key);
  assert.equal(await reopened.get(key),null);
  assert.equal((await reopened.list({prefix:'translation-job/'})).objects.length,0);
  assert.equal((await (await reopened.get(legacy)).json()).name,'Existing restaurant');
});

test('real filesystem: existing restaurant migration persists queue and repairs descriptions and markers',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'menucase-queue-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const bucket=await createLocalBucket(directory);
  const slug='the-mohon';
  const id='00000000-0000-4000-8000-000000000001';
  const key='item/'+slug+'/'+id;
  const original='Приготовлено по домашнему рецепту';
  await bucket.put('restaurant/'+slug,JSON.stringify({slug,name:'Restaurant'}));
  await bucket.put(key,JSON.stringify({id,name:'Шакароб',description:original,descriptions:{en:original},
    markers:[{name:'Авторская заправка',x:20,y:30}],price:'30 000 сум',photoId:'photo-id',category:'food',created:1}));
  const worker=app({},[]);
  const translations={
    uz:['Uy retsepti asosida tayyorlangan','Maxsus sous'],
    en:['Prepared using a homemade recipe','Signature dressing'],
    tg:['Аз рӯйи дастури хонагӣ омода шудааст','Соуси махсус'],
    tr:['Ev tarifine göre hazırlanmıştır','Özel sos'],
    zh:['按家庭食谱烹制','特色酱汁'],
    es:['Preparado según una receta casera','Aderezo de la casa']
  };
  const env={BUCKET:bucket,TRANSLATOR_READY:()=>true,LOCAL_TRANSLATE:async(texts,target)=>texts.map(text=>translations[target][text===original?0:1])};
  await worker.migrateMenuContent(env);
  assert.equal((await bucket.list({prefix:'translation-job/'})).objects.length,1);
  assert.ok(await bucket.get('translation-migration/menu-content-v4'));
  for(let i=0;i<6;i++) assert.equal(await worker.processTranslationJob(env),true);
  const saved=await (await bucket.get(key)).json();
  for(const [code,values] of Object.entries(translations)) {
    assert.equal(saved.descriptions[code],values[0]);
    assert.equal(saved.markers[0].names[code],values[1]);
  }
  assert.equal(saved.description,original);
  assert.equal(saved.price,'30 000 сум');
  assert.equal(saved.photoId,'photo-id');
  assert.deepEqual([saved.markers[0].x,saved.markers[0].y],[20,30]);
  assert.equal((await bucket.list({prefix:'translation-job/'})).objects.length,0);
  const response=await worker.fetch(new Request('https://menu.test/api/restaurants/'+slug),env);
  assert.equal(response.status,200);
  assert.equal((await response.json()).items[0].descriptions.en,translations.en[0]);
});
