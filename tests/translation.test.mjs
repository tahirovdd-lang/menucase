import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';

const codes=['uz','en','tg','tr','zh','es'];
const origin='https://menu.test';
const slug='test-restaurant';
const token='a'.repeat(64);
const id='c0f7f861-2e37-4c55-82fb-a1ec64338164';
const words={uz:'Salat',en:'Salad',tg:'Хӯриш',tr:'Salata',zh:'沙拉',es:'Ensalada'};

function fixture() {
  const records=new Map();
  let revision=0;
  const bucket={
    async get(key) {
      const entry=records.get(key);
      return entry ? {etag:entry.etag,json:async()=>JSON.parse(entry.value)} : null;
    },
    async put(key,value,{onlyIf}={}) {
      if(onlyIf?.etagMatches && records.get(key)?.etag!==onlyIf.etagMatches) return null;
      if(onlyIf?.etagDoesNotMatch==='*' && records.has(key)) return null;
      const etag=String(++revision);
      records.set(key,{value,etag});
      return {etag};
    },
    async delete(key){records.delete(key);},
    async list({prefix}) {return {objects:[...records.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))};}
  };
  const worker=app({},[]);
  let calls=0;
  let ready=true;
  const env={BUCKET:bucket,TRANSLATOR_READY:()=>ready,LOCAL_TRANSLATE:async (texts,target)=>{
    calls++;
    return texts.map(text=>words[target]+(text.includes('100')?' 100':''));
  }};
  const put=(key,value)=>bucket.put(key,JSON.stringify(value));
  const initialized=Promise.all([
    put('restaurant/'+slug,{name:'Restaurant',slug,admins:['telegram:12345']}),
    put('restaurant/other',{name:'Other',slug:'other',admins:['telegram:12345']}),
    put('session/'+createHash('sha256').update(token).digest('hex'),{telegramId:'12345',expires:Date.now()+60000}),
    put('item/'+slug+'/'+id,{id,name:'Шакароб',description:'Свежий салат 100 г',names:{es:'Ensalada de tomate'},descriptions:{},price:'30 000',photoId:'photo-test',category:'food',created:1})
  ]);
  async function post(action,body,auth=true,venue=slug) {
    await initialized;
    return worker.fetch(new Request(origin+'/api/manage/'+venue+'/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(auth?{Cookie:'menu_session='+token}:{})},body:JSON.stringify(body)}),env);
  }
  async function save(body,itemId='new') {
    await initialized;
    const form=new FormData();
    for(const [key,val] of Object.entries({name:'Шакароб',description:'Свежий салат 100 г',price:'30 000',category:'food',names:'{}',descriptions:'{}',markers:'[]',...body})) form.set(key,val);
    return worker.fetch(new Request(origin+'/api/manage/'+slug+'/'+itemId,{method:'POST',headers:{Origin:origin,Cookie:'menu_session='+token},body:form}),env);
  }
  return {post,bucket,env,put,initialized,worker,save,calls:()=>calls,setReady:value=>{ready=value;}};
}

test('local provider, shared cache, permissions, queue and manual translations',async t=>{
  const originalFetch=globalThis.fetch;
  globalThis.fetch=async()=>{throw new Error('Translation must never use external HTTP APIs');};
  t.after(()=>{globalThis.fetch=originalFetch;});
  const f=fixture();
  assert.equal((await f.post('translate',{name:'Шакароб'},false)).status,401);
  assert.equal((await f.post('translate',{name:'Шакароб'},true,'missing')).status,403);
  assert.equal((await f.post('translate',{name:'Шакароб',target:'de'})).status,400);
  assert.equal(f.calls(),0);
  let response=await f.post('translate',{name:'Шакароб',description:'Свежий салат 100 г'});
  assert.equal(response.status,200);
  const first=await response.json();
  assert.deepEqual(Object.keys(first.names).sort(),[...codes].sort());
  assert.deepEqual(Object.keys(first.descriptions).sort(),[...codes].sort());
  assert.equal(first.names.zh,'沙拉');
  assert.equal(f.calls(),6);
  response=await f.post('translate',{name:'Шакароб',description:'Свежий салат 100 г'},true,'other');
  assert.deepEqual(await response.json(),first);
  assert.equal(f.calls(),6);
  const enqueue=await f.post('translate-menu',{});
  assert.equal((await enqueue.json()).queued,1);
  await f.post('translate-menu',{});
  assert.equal((await f.bucket.list({prefix:'translation-job/'})).objects.length,1);
  f.setReady(false);
  assert.equal(await f.worker.processTranslationJob(f.env),false);
  f.setReady(true);
  for(let i=0;i<6;i++) assert.equal(await f.worker.processTranslationJob(f.env),true);
  const saved=await (await f.bucket.get('item/'+slug+'/'+id)).json();
  assert.equal(saved.names.es,'Ensalada de tomate');
  assert.equal(saved.price,'30 000');
  assert.equal(saved.photoId,'photo-test');
  assert.equal(Object.keys(saved.names).length,6);
  assert.equal(Object.keys(saved.descriptions).length,6);
  assert.equal(f.calls(),6);
  assert.equal((await (await f.post('translate-menu',{})).json()).queued,0);
  const created=await f.save({name:'Суп',description:'Суп 100 г'});
  assert.equal(created.status,201);
  const {item,translationQueued}=await created.json();
  assert.equal(translationQueued,true);
  assert.equal(f.calls(),6); // Save does not block on inference.
  for(let i=0;i<6;i++) await f.worker.processTranslationJob(f.env);
  const translated=await (await f.bucket.get('item/'+slug+'/'+item.id)).json();
  assert.equal(Object.keys(translated.names).length,6);
  const change=await f.save({name:'Новый суп',description:'Суп 100 г',names:JSON.stringify(translated.names),descriptions:JSON.stringify(translated.descriptions)},item.id);
  const changed=await change.json();
  assert.equal(changed.translationQueued,true);
  assert.deepEqual(changed.item.names,{});
  assert.deepEqual(changed.item.descriptions,translated.descriptions);
  f.env.LOCAL_TRANSLATE=async()=>['wrong 999','wrong 999'];
  const invalid=await (await f.post('translate',{name:'Чай 10',description:'Чай 10',target:'en'})).json();
  assert.deepEqual(invalid.names,{});
  assert.deepEqual(invalid.descriptions,{});
});
