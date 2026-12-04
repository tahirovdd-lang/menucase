import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';

const codes=['uz','en','tg','tr','zh','es'];
const origin='https://menu.test';
const slug='test-restaurant';
const token='a'.repeat(64);
const id='c0f7f861-2e37-4c55-82fb-a1ec64338164';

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
      const etag=String(++revision);
      records.set(key,{value,etag});
      return {etag};
    },
    async list({prefix}) {return {objects:[...records.keys()].filter(key=>key.startsWith(prefix)).map(key=>({key}))};}
  };
  const worker=app({},[]);
  const env={BUCKET:bucket,GOOGLE_TRANSLATE_API_KEY:'test-key'};
  const put=(key,value)=>bucket.put(key,JSON.stringify(value));
  const ready=Promise.all([
    put('restaurant/'+slug,{name:'Restaurant',slug,admins:['telegram:12345']}),
    put('session/'+createHash('sha256').update(token).digest('hex'),{telegramId:'12345',expires:Date.now()+60000}),
    put('item/'+slug+'/'+id,{id,name:'Шакароб',description:'Свежий салат',names:{es:'Ensalada de tomate'},descriptions:{},price:'30 000',photoId:'photo-test',category:'food',created:1})
  ]);
  async function post(action,body,auth=true,venue=slug) {
    await ready;
    return worker.fetch(new Request(origin+'/api/manage/'+venue+'/'+action,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',...(auth?{Cookie:'menu_session='+token}:{})},body:JSON.stringify(body)}),env);
  }
  return {post,bucket,env,put,ready};
}

test('batch translation, cache, missing-only repair, permissions and fallback',async t=>{
  const originalFetch=globalThis.fetch;
  t.after(()=>{globalThis.fetch=originalFetch;});
  const f=fixture();
  let googleCalls=0;
  let memoryCalls=0;
  let mode='google';
  globalThis.fetch=async (url,options)=>{
    if(String(url).startsWith('https://translation.googleapis.com/')) {
      googleCalls++;
      assert.equal(options.headers['X-Goog-Api-Key'],'test-key');
      const {q,target,source}=JSON.parse(options.body);
      assert.equal(source,'ru');
      if(mode!=='google') return new Response('',{status:503});
      return Response.json({data:{translations:q.map(value=>({translatedText:target+' '+value+' &amp; x'}))}});
    }
    memoryCalls++;
    const query=new URL(url);
    if(mode==='limited') return new Response('',{status:429});
    return Response.json({responseStatus:200,responseData:{translatedText:'MM '+query.searchParams.get('langpair')+' '+query.searchParams.get('q')}});
  };
  assert.equal((await f.post('translate',{name:'Шакароб'},false)).status,401);
  assert.equal((await f.post('translate',{name:'Шакароб'},true,'other')).status,403);
  assert.equal(googleCalls,0);
  let response=await f.post('translate',{name:'Шакароб',description:'Свежий салат'});
  assert.equal(response.status,200);
  const first=await response.json();
  assert.deepEqual(Object.keys(first.names).sort(),[...codes].sort());
  assert.deepEqual(Object.keys(first.descriptions).sort(),[...codes].sort());
  assert.equal(first.names.zh,'zh-CN Шакароб & x');
  assert.equal(googleCalls,6);
  assert.equal(memoryCalls,0);
  response=await f.post('translate',{name:'Шакароб',description:'Свежий салат'});
  assert.deepEqual(await response.json(),first);
  assert.equal(googleCalls,6);
  response=await f.post('translate-missing',{id});
  const repair=await response.json();
  assert.equal(repair.added,11);
  assert.equal(repair.remaining,0);
  assert.equal(repair.item.names.es,'Ensalada de tomate');
  assert.equal(repair.item.price,'30 000');
  assert.equal(repair.item.photoId,'photo-test');
  const saved=await (await f.bucket.get('item/'+slug+'/'+id)).json();
  assert.deepEqual(saved,repair.item);
  assert.equal(googleCalls,6);
  assert.equal((await (await f.post('translate-missing',{id})).json()).added,0);
  mode='fallback';
  response=await f.post('translate',{name:'Суп'});
  const fallback=await response.json();
  assert.equal(Object.keys(fallback.names).length,6);
  assert.equal(memoryCalls,6);
  mode='limited';
  response=await f.post('translate',{name:'Чай',description:'Горячий напиток'});
  assert.deepEqual(await response.json(),{names:{},descriptions:{}});
  assert.equal(memoryCalls,7);
  response=await f.post('translate',{name:'Шакароб',description:'Свежий салат'});
  assert.deepEqual(await response.json(),first);
  assert.equal(memoryCalls,7);
  response=await f.post('translate',{name:'Кофе'});
  assert.deepEqual(await response.json(),{names:{},descriptions:{}});
  assert.equal(memoryCalls,7);
});
