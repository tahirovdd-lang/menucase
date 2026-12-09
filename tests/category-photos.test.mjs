import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';
import {createLocalBucket} from '../local-bucket.mjs';
import {sectionCategories} from '../public/languages.js';

const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const categories=Object.fromEntries(Object.keys(sectionCategories).map(key=>[key,true]));
const visible=new Function('categories',src.slice(src.indexOf('function visibleCategories('),src.indexOf('function draw()'))+';return visibleCategories;')(categories);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQ1sAAAAASUVORK5CYII=','base64');

test('enabled business lunch and combo are visible even when empty; disabled categories are hidden even with covers and items',()=>{
  assert.deepEqual(visible({},[],{}),['food','drinks','alcohol','business-lunch','combo']);
  assert.deepEqual(visible({'business-lunch':false,combo:false,alcohol:false},[{category:'business-lunch'},{category:'combo'}],{combo:'/photo'}),['food','drinks']);
  assert.ok(visible({},[],{other:'/photo'}).includes('other'));
});

test('category photos are center-cropped and compressed; temporary URLs are released even on decoding errors',async()=>{
  const calls=[],image={naturalWidth:2000,naturalHeight:1000,decode:async()=>{}};
  const canvas={getContext:()=>({fillRect(){},drawImage(...args){calls.push(args);}}),toBlob(callback,type,quality){calls.push([type,quality]);callback(new Blob([new Uint8Array(quality===.86?600000:100000)],{type}));}};
  const prepare=new Function('Image','document','URL',src.slice(src.indexOf('async function prepareCategoryPhoto('),src.indexOf('async function manageMenu('))+';return prepareCategoryPhoto;')(function(){return image;},{createElement:()=>canvas},{createObjectURL:()=> 'blob:test',revokeObjectURL:url=>calls.push(url)});
  const photo=await prepare(new Blob([new Uint8Array(3000000)],{type:'image/png'}));
  assert.equal(photo.type,'image/jpeg');assert.equal(photo.size,100000);
  assert.equal(canvas.width,800);assert.equal(canvas.height,800);
  assert.deepEqual(calls[0].slice(1),[500,0,1000,1000,0,0,800,800]);assert.equal(calls.at(-1),'blob:test');
  image.decode=async()=>{throw Error('invalid');};
  await assert.rejects(prepare(new Blob(['bad'])),/Не удалось открыть/);
  assert.equal(calls.at(-1),'blob:test');
});

test('business lunch and combo cover upload, preview, hide, restore, replace, delete and access isolation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'menucase-covers-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bucket=await createLocalBucket(dir),worker=app({},sectionCategories),env={BUCKET:bucket,OWNER_TELEGRAM_ID:'111'};
  const put=(k,v)=>bucket.put(k,JSON.stringify(v));
  await put('restaurant/guzar',{slug:'guzar',name:'Guzar',admins:['telegram:222'],enabled:true});
  const tokens={admin:'a'.repeat(64),owner:'b'.repeat(64),outsider:'c'.repeat(64)};
  for(const [who,id] of [['admin','222'],['owner','111'],['outsider','333']])await put('session/'+createHash('sha256').update(tokens[who]).digest('hex'),{telegramId:id,expires:Date.now()+600000});
  const origin='https://menu.test';
  const req=(path,{who,method='GET',body}={})=>{
    const headers={};if(who)headers.Cookie='menu_session='+tokens[who];
    if(method!=='GET')headers.Origin=origin;
    if(body&&!(body instanceof FormData)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
    return worker.fetch(new Request(origin+path,{method,headers,body}),env);
  };
  const upload=(path,who,bytes=png)=>{const form=new FormData();form.append('photo',new Blob([bytes],{type:'image/png'}),'cover.png');return req(path,{who,method:'POST',body:form});};
  const guest=async()=> (await req('/api/restaurants/guzar')).json();
  const toggle=(category,enabled)=>req('/api/manage/guzar/category-visibility',{who:'admin',method:'POST',body:{category,enabled}});
  assert.equal((await guest()).items.length,0);
  for(const category of ['business-lunch','combo']){
    const path='/api/manage/guzar/category-photo/'+category,publicPath='/api/restaurants/guzar/category-photo/'+category;
    assert.equal((await upload(path,'outsider')).status,403);
    assert.equal((await req(path,{who:'admin'})).status,404);
    const saved=await upload(path,'admin');assert.equal(saved.status,200);assert.equal((await saved.json()).photo,publicPath);
    assert.equal((await guest()).categoryPhotos[category],publicPath);
    const image=await req(publicPath);assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/png');assert.deepEqual(Buffer.from(await image.arrayBuffer()),png);
    assert.equal((await toggle(category,false)).status,200);
    assert.equal((await guest()).categoryPhotos[category],undefined);
    assert.equal((await req(publicPath)).status,404);
    assert.equal((await req(path,{who:'admin'})).status,200);
    assert.equal((await upload(path,'owner')).status,200);
    assert.equal((await toggle(category,true)).status,200);
    assert.equal((await guest()).categoryPhotos[category],publicPath);
    assert.equal((await upload(path,'admin',Buffer.from('bad image'))).status,400);
    assert.equal((await req(publicPath)).status,200);
    assert.equal((await req(path,{who:'admin',method:'DELETE'})).status,200);
    assert.equal((await guest()).categoryPhotos[category],undefined);
    assert.equal((await guest()).restaurant.categoryVisibility[category],true);
  }
  assert.equal((await upload('/api/manage/guzar/category-photo/wrong','admin')).status,404);
  assert.equal((await req('/api/restaurants/guzar/category-photo/wrong')).status,404);
});

test('business lunch schedule is optional, localized, persisted per restaurant and hidden with the category',async t=>{
  const format=new Function(src.slice(src.indexOf('const lunchDayLabels='),src.indexOf('function draw()'))+';return lunchHoursText;')();
  const hours={days:'weekdays',from:'11:00',to:'16:00'};
  assert.equal(format(hours,'ru'),'По будням · 11:00–16:00');
  for(const lang of ['uz','en','tg','tr','zh','es']) assert.match(format(hours,lang),/11:00–16:00/);
  assert.equal(format(null,'ru'),'');
  const dir=await mkdtemp(join(tmpdir(),'menucase-lunch-hours-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bucket=await createLocalBucket(dir),worker=app({},sectionCategories),env={BUCKET:bucket,OWNER_TELEGRAM_ID:'111'};
  const put=(k,v)=>bucket.put(k,JSON.stringify(v));
  for(const [slug,admin] of [['guzar','222'],['other','333']]) await put('restaurant/'+slug,{slug,name:slug,admins:['telegram:'+admin],enabled:true});
  const tokens={admin:'a'.repeat(64),other:'b'.repeat(64)};
  for(const [who,id] of [['admin','222'],['other','333']])await put('session/'+createHash('sha256').update(tokens[who]).digest('hex'),{telegramId:id,expires:Date.now()+600000});
  const origin='https://menu.test';
  const req=(path,who,body)=>worker.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{...(who?{Cookie:'menu_session='+tokens[who]}:{}),...(body?{Origin:origin,'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),env);
  const path='/api/manage/guzar/business-lunch-hours',publicPath='/api/restaurants/guzar';
  const guest=async()=> (await (await req(publicPath)).json()).restaurant;
  assert.equal((await guest()).businessLunchHours,null);
  assert.equal((await req(path,'other',{hours})).status,403);
  assert.equal((await req(path,'admin',{hours:{...hours,from:'18:00'}})).status,400);
  assert.equal((await req(path,'admin',{hours})).status,200);
  assert.deepEqual((await guest()).businessLunchHours,hours);
  assert.equal((await (await req('/api/restaurants/other')).json()).restaurant.businessLunchHours,null);
  const toggle=enabled=>req('/api/manage/guzar/category-visibility','admin',{category:'business-lunch',enabled});
  assert.equal((await toggle(false)).status,200);
  assert.equal((await guest()).businessLunchHours,null);
  assert.deepEqual((await (await req(path,'admin')).json()).businessLunchHours,hours);
  assert.equal((await toggle(true)).status,200);
  assert.deepEqual((await guest()).businessLunchHours,hours);
  assert.equal((await req(path,'admin',{hours:null})).status,200);
  assert.equal((await guest()).businessLunchHours,null);
});
