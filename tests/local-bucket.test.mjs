import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {sectionCategories} from '../public/languages.js';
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
  assert.ok(await bucket.get('translation-migration/menu-content-v6'));
  for(let i=0;i<12;i++) assert.equal(await worker.processTranslationJob(env),true);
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

test('all languages get descriptions first; one failing language and ingredient labels do not block the rest',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'menucase-fair-queue-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const bucket=await createLocalBucket(directory);
  const slug='the-mohon',id='00000000-0000-4000-8000-000000000002';
  const key='item/'+slug+'/'+id,description='Приготовлено по домашнему рецепту';
  const markers=Array.from({length:12},(_,i)=>({name:'Авторская заправка '+i,x:i,y:30}));
  await bucket.put('restaurant/'+slug,JSON.stringify({slug,name:'Restaurant'}));
  await bucket.put(key,JSON.stringify({id,name:'Шакароб',description,descriptions:{},markers,category:'food',created:1}));
  const worker=app({},[]);
  const seen=[];
  const translations={uz:'',en:'Homemade recipe',tg:'Бо дастури хонагӣ омода шудааст',tr:'Ev tarifine göre hazırlandı',zh:'按家庭食谱制作',es:'Preparado según una receta casera'};
  const env={BUCKET:bucket,TRANSLATOR_READY:()=>true,LOCAL_TRANSLATE:async(texts,target,options)=>{
    assert.equal(options.background,true);
    seen.push([target,...texts]);
    return texts.map(text=>text===description?translations[target]:'');
  }};
  await worker.migrateMenuContent(env);
  for(let i=0;i<6;i++) await worker.processTranslationJob(env);
  assert.deepEqual(seen.map(([target])=>target),['uz','en','tg','tr','zh','es']);
  assert.ok(seen.every(([,source,...rest])=>source===description && rest.length===0));
  const saved=await (await bucket.get(key)).json();
  for(const [code,value] of Object.entries(translations)) if(value) assert.equal(saved.descriptions[code],value);
  assert.ok(saved.markers.every(marker=>Object.keys(marker.names).length===0));
  const {key:jobKey}=(await bucket.list({prefix:'translation-job/'})).objects[0];
  const job=await (await bucket.get(jobKey)).json();
  assert.equal(job.batch,1);
  assert.equal(job.target,0);
});

test('new drink saves are queued before old menu work; missing job is restored after a transient failure',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'menucase-new-item-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const bucket=await createLocalBucket(directory);
  const slug='the-mohon',oldId='00000000-0000-4000-8000-000000000003';
  const token='a'.repeat(64);
  await bucket.put('restaurant/'+slug,JSON.stringify({slug,name:'Restaurant',admins:['telegram:12345']}));
  await bucket.put('session/'+createHash('sha256').update(token).digest('hex'),JSON.stringify({telegramId:'12345',expires:Date.now()+60000}));
  await bucket.put('item/'+slug+'/'+oldId,JSON.stringify({id:oldId,name:'Шакароб',description:'Старое описание',category:'food',created:1}));
  const worker=app({},sectionCategories);
  const seen=[];
  const translations={uz:'Yangi sharbat',en:'Fresh juice',tg:'Шарбати тару тоза',tr:'Taze meyve suyu',zh:'鲜榨果汁',es:'Zumo fresco'};
  const env={BUCKET:bucket,TRANSLATOR_READY:()=>true,LOCAL_TRANSLATE:async(texts,target)=>{seen.push(...texts);return texts.map(()=>translations[target]);}};
  await worker.migrateMenuContent(env);
  const save=async(name,description,section='juices')=>{
    const form=new FormData();
    for(const [key,value] of Object.entries({name,description,category:'drinks',section,price:'25000',names:'{}',descriptions:'{}',markers:'[]'})) form.set(key,value);
    return worker.fetch(new Request('https://menu.test/api/manage/'+slug+'/new',{method:'POST',headers:{Origin:'https://menu.test',Cookie:'menu_session='+token},body:form}),env);
  };
  const description='Свежевыжатый сок из спелых сочных апельсинов с ярким цитрусовым ароматом.';
  const response=await save('Апельсиновый фреш',description);
  assert.equal(response.status,201);
  const created=await response.json();
  assert.equal(created.translationQueued,true);
  assert.equal(created.translationPending,true);
  for(let i=0;i<6;i++) await worker.processTranslationJob(env);
  const item=await (await bucket.get('item/'+slug+'/'+created.item.id)).json();
  assert.equal(Object.keys(item.descriptions).length,6);
  assert.ok(seen.includes(description));
  assert.ok(!seen.includes('Старое описание'));
  assert.equal(item.section,'juices');
  assert.equal(item.price,'25000');
  // Simulate a failed queue write after an otherwise successful save.
  const realPut=bucket.put.bind(bucket);
  bucket.put=async(key,...args)=>{if(key.startsWith('translation-job/')) throw Object.assign(new Error('temporary test error'),{code:'EIO'});return realPut(key,...args);};
  const failed=await (await save('Яблочный фреш','Свежевыжатый яблочный сок с фруктовым ароматом.')).json();
  assert.equal(failed.translationQueued,false);
  assert.equal(failed.translationPending,true);
  bucket.put=realPut;
  await worker.reconcileMenuTranslations(env);
  assert.ok((await bucket.list({prefix:'translation-job/'+slug+'/'+failed.item.id+'/'})).objects.length===1);
});
