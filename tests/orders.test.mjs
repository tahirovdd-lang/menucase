import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {app} from '../server.mjs';
import {createLocalBucket} from '../local-bucket.mjs';

const id='00000000-0000-4000-8000-000000000001';
const hash=s=>createHash('sha256').update(s).digest('hex');
const rand=n=>randomBytes(n).toString('hex');
const origin='https://menu.test';
async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'menucase-orders-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const bucket=await createLocalBucket(dir);
  const keypair=generateKeyPairSync('ed25519');
  const env={BUCKET:bucket,OWNER_TELEGRAM_ID:'111',REGISTRATION_BOT_PUBLIC_KEY:keypair.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('base64'),MENUCASE_TELEGRAM_BOT_USERNAME:'Menucase_bot'};
  const worker=app({},[]);
  const put=(k,v)=>bucket.put(k,JSON.stringify(v));
  for(const [slug,admin] of [['one','222'],['two','333']]) {
    await put('restaurant/'+slug,{slug,name:slug,admins:['telegram:'+admin],enabled:true});
    await put('item/'+slug+'/'+id,{id,name:'Плов',nameTranslations:{en:'Plov'},price:'45 000 сум',category:'food',created:1});
  }
  const tokens={owner:rand(32),one:rand(32),two:rand(32)};
  for(const [who,telegramId] of [['owner','111'],['one','222'],['two','333']])await put('session/'+hash(tokens[who]),{telegramId,expires:Date.now()+600000});
  const req=(path,{body,who,headers={},method=body?'POST':'GET'}={})=>{
    const h={...headers};if(who)h.Cookie='menu_session='+tokens[who];
    if(body){h.Origin=origin;h['Content-Type']='application/json';}
    return worker.fetch(new Request(origin+path,{method,headers:h,body:body?JSON.stringify(body):undefined}),env);
  };
  const bot=(body)=>{
    const raw=JSON.stringify(body),timestamp=String(Math.floor(Date.now()/1000)),sig=sign(null,Buffer.from('MenuCase registration v1\n'+timestamp+'\n'+raw),keypair.privateKey);
    return worker.fetch(new Request(origin+'/api/registration-bot',{method:'POST',headers:{'Content-Length':String(Buffer.byteLength(raw)),'X-MenuCase-Time':timestamp,'X-MenuCase-Signature':sig.toString('base64')},body:raw}),env);
  };
  const settings={enabled:true,types:['pickup','delivery','preorder'],payments:['cash','card'],minimum:0,deliveryFee:15000,opens:'00:00',closes:'00:00',prepMinutes:30,stopList:[]};
  const order=()=>({id:rand(16),token:rand(32),name:'Иван',phone:'+998901234567',type:'delivery',address:'Адрес',payment:'cash',time:'19:30',comment:'Позвонить',lines:[{id,quantity:2,price:45000,comment:'Без лука'}],total:105000});
  const enable=async()=>{assert.equal((await req('/api/manage/one/ordering',{who:'owner',body:{action:'permission',allowed:true}})).status,200);assert.equal((await req('/api/manage/one/ordering',{who:'one',body:settings})).status,200);};
  return {bucket,worker,env,req,bot,settings,order,enable};
}
test('restaurant toggle, authoritative prices, persistence, idempotency, tenant isolation and private customer tracking',async t=>{
  const {bucket,req,settings,order,enable}=await setup(t);
  assert.equal((await (await req('/api/restaurants/one')).json()).restaurant.ordering.enabled,false);
  assert.equal((await req('/api/orders/one',{body:order()})).status,409);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:settings})).status,403);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:{action:'permission',allowed:true}})).status,403);
  await enable();
  assert.equal((await (await req('/api/restaurants/one')).json()).restaurant.ordering.enabled,true);
  const o=order();
  assert.equal((await req('/api/orders/one',{body:{...o,total:1}})).status,409);
  assert.equal((await req('/api/orders/one',{body:{...o,lines:[{id,quantity:2,price:1}]}})).status,409);
  assert.equal((await req('/api/orders/one',{body:o})).status,201);
  assert.equal((await req('/api/orders/one',{body:o})).status,200);
  assert.equal((await bucket.list({prefix:'order/one/'})).objects.length,1);
  assert.equal((await req('/api/orders/one/'+o.id)).status,404);
  assert.equal((await req('/api/orders/one/'+o.id,{headers:{Authorization:'Bearer '+rand(32)}})).status,404);
  const publicOrder=(await (await req('/api/orders/one/'+o.id,{headers:{Authorization:'Bearer '+o.token}})).json()).order;
  assert.equal(publicOrder.total,105000);assert.equal(publicOrder.phone,undefined);assert.equal(publicOrder.proof,undefined);
  assert.equal((await req('/api/manage/one/orders',{who:'two'})).status,403);
  assert.equal((await req('/api/manage/one/orders',{who:'one'})).status,200);
  const listing=await (await req('/api/manage/one/orders',{who:'one'})).json();
  assert.equal(listing.orders[0].lines[0].comment,'Без лука');assert.equal(listing.orders[0].proof,undefined);
  assert.equal((await req('/api/manage/one/orders/'+o.id,{who:'one',body:{status:'completed'}})).status,409);
  for(const status of ['preparing','ready','delivering','completed'])assert.equal((await req('/api/manage/one/orders/'+o.id,{who:'one',body:{status}})).status,200);
  assert.equal((await (await req('/api/order-stats',{who:'owner'})).json()).turnover,105000);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:{action:'toggle',enabled:false}})).status,200);
  assert.equal((await req('/api/orders/one',{body:order()})).status,409);
  assert.equal((await (await req('/api/manage/one/orders',{who:'one'})).json()).orders.length,1);
});
test('signed Telegram link and notification lease, acknowledge, callback, and restaurant isolation',async t=>{
  const {req,bot,order,enable}=await setup(t);await enable();
  const link=await (await req('/api/manage/one/ordering',{who:'one',body:{action:'link'}})).json();
  assert.match(link.code,/^ordlink_/);
  assert.equal((await bot({action:'order-link',code:link.code,chatId:'-100123',telegramId:'333',chatTitle:'Staff'})).status,403);
  assert.equal((await bot({action:'order-link',code:link.code,chatId:'-100123',telegramId:'222',chatTitle:'Staff'})).status,200);
  assert.equal((await bot({action:'order-link',code:link.code,chatId:'-100999',telegramId:'222',chatTitle:'Other'})).status,410);
  const o=order();assert.equal((await req('/api/orders/one',{body:o})).status,201);
  const notice=(await (await bot({action:'order-poll'})).json()).notice;
  assert.equal(notice.chatId,'-100123');assert.equal(notice.id,o.id);assert.match(notice.text,/105/);
  assert.equal((await (await bot({action:'order-poll'})).json()).notice,null);
  assert.equal((await bot({action:'order-status',id:o.id,status:'preparing',chatId:'-100999',telegramId:'222'})).status,403);
  assert.equal((await bot({action:'order-status',id:o.id,status:'preparing',chatId:'-100123',telegramId:'222'})).status,200);
  assert.equal((await bot({action:'order-ack',slug:'one',id:o.id,lease:notice.lease,status:'sent'})).status,200);
  const current=(await (await req('/api/manage/one/orders',{who:'one'})).json()).orders[0];
  assert.equal(current.status,'preparing');assert.equal(current.notification,'sent');
  assert.equal((await (await bot({action:'order-poll'})).json()).notice,null);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:{action:'disconnect'}})).status,200);
  assert.equal((await bot({action:'order-status',id:o.id,status:'ready',chatId:'-100123',telegramId:'222'})).status,403);
});
test('stop list, delivery fee, min, disabled venue, and disabled permission prevent ordering',async t=>{
  const {req,settings,order,enable}=await setup(t);await enable();
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:{...settings,stopList:[id]}})).status,200);
  assert.equal((await req('/api/orders/one',{body:order()})).status,409);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:{...settings,minimum:100000}})).status,200);
  assert.equal((await req('/api/orders/one',{body:order()})).status,400);
  assert.equal((await req('/api/manage/one/ordering',{who:'one',body:settings})).status,200);
  assert.equal((await req('/api/admin',{who:'owner',body:{action:'status',slug:'one',enabled:false}})).status,200);
  assert.equal((await req('/api/orders/one',{body:order()})).status,409);
  assert.equal((await req('/api/manage/one/ordering',{who:'owner',body:{action:'permission',allowed:false}})).status,200);
  assert.equal((await (await req('/api/manage/one/ordering',{who:'one'})).json()).settings.enabled,false);
});

test('category switches hide guest menu and ordering without deleting restaurant data',async t=>{
  const {bucket,req,order,enable}=await setup(t);
  const endpoint='/api/manage/one',publicMenu='/api/restaurants/one';
  const toggle=(category,enabled,who='one')=>req(endpoint+'/category-visibility',{who,body:{category,enabled}});
  const alcoholId='00000000-0000-4000-8000-000000000002';
  const item={id:alcoholId,category:'alcohol',name:'Вино',price:'80000 сум',created:2};
  await bucket.put('item/one/'+alcoholId,JSON.stringify(item));
  await bucket.put('category-photo/one/alcohol','cover',{httpMetadata:{contentType:'image/webp'}});
  let data=await (await req(publicMenu)).json();
  assert.deepEqual(data.restaurant.categoryVisibility,{food:true,drinks:true,alcohol:true,'business-lunch':true,combo:true,other:true});
  assert.equal(data.items.length,2);
  assert.equal((await toggle('alcohol',false,'two')).status,403);
  assert.equal((await toggle('alcohol',false,null)).status,401);
  assert.equal((await toggle('unknown',false)).status,400);
  assert.equal((await toggle('alcohol','false')).status,400);
  assert.equal((await toggle('alcohol',false)).status,200);
  data=await (await req(publicMenu)).json();
  assert.equal(data.restaurant.categoryVisibility.alcohol,false);
  assert.equal(data.items.length,1);
  assert.equal(data.categoryPhotos.alcohol,undefined);
  assert.equal((await req(publicMenu+'/category-photo/alcohol')).status,404);
  assert.equal((await req(endpoint+'/category-photo/alcohol',{who:'one'})).status,200);
  let managed=await (await req(endpoint,{who:'one'})).json();
  assert.equal(managed.items.length,2);assert.equal(managed.categoryVisibility.alcohol,false);
  assert.deepEqual(await (await bucket.get('item/one/'+alcoholId)).json(),item);
  assert.equal(managed.items.find(x=>x.id===alcoholId).name,item.name);
  assert.equal((await (await req('/api/restaurants/two')).json()).restaurant.categoryVisibility.alcohol,true);
  await enable();
  const o=order();o.lines=[{id:alcoholId,quantity:1,price:80000}];o.total=95000;
  assert.equal((await req('/api/orders/one',{body:o})).status,409);
  assert.equal((await toggle('alcohol',true,'owner')).status,200);
  data=await (await req(publicMenu)).json();
  assert.equal(data.items.length,2);assert.ok(data.categoryPhotos.alcohol);
  assert.equal((await req('/api/orders/one',{body:o})).status,201);
  for(const category of ['food','drinks','alcohol','business-lunch','combo','other'])assert.equal((await toggle(category,false)).status,200);
  data=await (await req(publicMenu)).json();
  assert.deepEqual(data.items,[]);assert.deepEqual(data.categoryPhotos,{});
  managed=await (await req(endpoint,{who:'one'})).json();
  assert.equal(managed.items.length,2);
});

test('business lunch and combo categories can be switched independently and ordered when active',async t=>{
 const {bucket,req,order,enable}=await setup(t);await enable();
 const items=[{id:'00000000-0000-4000-8000-000000000003',name:'Бизнес-ланч 1',category:'business-lunch',price:'65000 сум',created:3},{id:'00000000-0000-4000-8000-000000000004',name:'Комбо 1',category:'combo',price:'65000 сум',created:4}];
 for(const item of items)await bucket.put('item/one/'+item.id,JSON.stringify(item));
 const toggle=(category,enabled)=>req('/api/manage/one/category-visibility',{who:'one',body:{category,enabled}});
 const menu=async()=>await (await req('/api/restaurants/one')).json();
 for(const item of items){
   assert.equal((await toggle(item.category,false)).status,200);
   assert.equal((await menu()).items.some(x=>x.id===item.id),false);
   const other=items.find(x=>x.id!==item.id);
   assert.equal((await menu()).items.some(x=>x.id===other.id),true);
   const o=order();o.lines=[{id:item.id,quantity:1,price:65000}];o.total=80000;
   assert.equal((await req('/api/orders/one',{body:o})).status,409);
   assert.equal((await toggle(item.category,true)).status,200);
   assert.equal((await req('/api/orders/one',{body:o})).status,201);
 }
});

test('ordering settings remain locked until owner grants permission, including after revocation',async t=>{
  const {req,settings}=await setup(t);
  const path='/api/manage/one/ordering';
  const get=async who=>(await (await req(path,{who})).json()).settings;
  assert.deepEqual(await get('one'),{allowed:false,enabled:false});
  assert.equal((await get('owner')).prepMinutes,30);
  for(const body of [{action:'toggle',enabled:false},{action:'link'},{action:'disconnect'},{...settings,enabled:false}])
    assert.equal((await req(path,{who:'one',body})).status,403);
  assert.equal((await req(path,{who:'owner',body:{action:'permission',allowed:true}})).status,200);
  assert.equal((await get('one')).allowed,true);
  assert.equal((await get('one')).enabled,false);
  assert.equal((await req(path,{who:'one',body:{...settings,enabled:false,prepMinutes:45}})).status,200);
  assert.equal((await get('one')).prepMinutes,45);
  assert.equal((await req(path,{who:'owner',body:{action:'permission',allowed:false}})).status,200);
  assert.deepEqual(await get('one'),{allowed:false,enabled:false});
  assert.equal((await req(path,{who:'one',body:{action:'link'}})).status,403);
  assert.equal((await get('owner')).prepMinutes,45);
  assert.equal((await req('/api/manage/one/orders',{who:'one'})).status,200);
});

test('ordering link stays visible and either opens centered dialog or navigates by permission',async()=>{
  const {readFile}=await import('node:fs/promises');
  const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const code=src.slice(src.indexOf('const orderingUnavailableMessage='),src.indexOf('function signInPanel()'));
  let allowed=false,modal=null,navigated='',checks=0;
  const el=(tag,text,className)=>({tag,text,className,children:[],append(...nodes){this.children.push(...nodes);},setAttribute(){},addEventListener(name,cb){this[name==='close'?'closeEvent':name]=cb;},showModal(){this.open=true;modal=this;},close(){this.open=false;this.closeEvent?.();},remove(){modal=null;}});
  const doc={querySelector:()=>modal?.open?modal:null,body:{append(){}}};
  const me={owner:false};
  const {orderingLink}=new Function('element','button','document','me','link','cabinetUrl','request','attempt','location',code+';return {orderingLink};')(
    el,(text,run)=>({text,run}),doc,me,(text,href)=>Object.assign(el('a',text),{href}),(_,section)=>'/admin?section='+section,
    async()=>{checks++;return {settings:{allowed}};},run=>run(),{assign:href=>navigated=href});
  const tab=orderingLink({slug:'one'});
  assert.equal(tab.text,'Приём заказов');
  let prevented=false;
  const click=async()=>{tab.click({preventDefault(){prevented=true;}});await new Promise(resolve=>setImmediate(resolve));};
  await click();
  assert.equal(prevented,true);assert.equal(navigated,'');assert.equal(modal.open,true);
  assert.match(modal.children[0].text,/Эта функция Вам недоступна/);
  assert.equal(modal.children[1].text,'Понятно');
  modal.children[1].run();assert.equal(modal,null);
  allowed=true;
  await click();
  assert.equal(navigated,'/admin?section=ordering');
  me.owner=true;prevented=false;
  await click();
  assert.equal(prevented,false);assert.equal(checks,2);
});

test('owner restaurant list switch changes only the selected restaurant permission and rolls back failed writes',async()=>{
  const {readFile}=await import('node:fs/promises');
  const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const code=src.slice(src.indexOf('function restaurantOrderingToggle('),src.indexOf('async function showOrdering('));
  const calls=[],status={textContent:''};let fail=false;
  const make=new Function('orderCheckbox','orderApi','attempt','status',code+';return restaurantOrderingToggle;')(
    (label,checked)=>{const input={checked,setAttribute(){}};return {label,querySelector:()=>input};},
    async(path,body)=>{calls.push({path,body});if(fail)throw Error('failed');return {settings:{allowed:body.allowed,enabled:false}};},
    async run=>{try{await run();}catch{}},status);
  const one={slug:'one',name:'One',ordering:{allowed:false}},two={slug:'two',name:'Two',ordering:{allowed:true}};
  const first=make(one),second=make(two),a=first.querySelector('input'),b=second.querySelector('input');
  assert.equal(first.label,'Приём заказов');
  assert.equal(a.checked,false);assert.equal(b.checked,true);
  a.checked=true;await a.onchange();
  assert.deepEqual(calls[0],{path:'/api/manage/one/ordering',body:{action:'permission',allowed:true}});
  assert.equal(one.ordering.allowed,true);assert.equal(two.ordering.allowed,true);
  fail=true;b.checked=false;await b.onchange();
  assert.equal(b.checked,true);assert.equal(b.disabled,false);
  fail=false;a.checked=false;await a.onchange();
  assert.equal(one.ordering.allowed,false);assert.equal(two.ordering.allowed,true);
});

test('two pizza sizes are accepted as separate order lines, missing and forged size prices are rejected',async t=>{
 const {bucket,req,order,enable}=await setup(t);await enable();
 await bucket.put('item/one/'+id,JSON.stringify({id,name:'Милли пицца',price:'80000 сум',sizes:{25:80000,30:115000,35:150000},category:'food',section:'pizza'}));
 const o=order();
 const lines=[{id,size:'25',quantity:1,price:80000},{id,size:'35',quantity:1,price:150000}];
 assert.equal((await req('/api/orders/one',{body:{...o,lines:[{id,quantity:1,price:80000}],total:95000}})).status,409);
 assert.equal((await req('/api/orders/one',{body:{...o,lines:[{...lines[1],price:80000}],total:95000}})).status,409);
 const accepted=await req('/api/orders/one',{body:{...o,lines,total:245000}});
 assert.equal(accepted.status,201);
 const stored=await (await bucket.get('order/one/'+o.id)).json();
 assert.equal(stored.lines[1].size,'35');assert.match(stored.lines[1].name,/35 см/);
});
