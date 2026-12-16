import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';
import {createLocalBucket} from '../local-bucket.mjs';
import {sectionCategories} from '../public/languages.js';
test('social links are private per restaurant, validated and shown only when enabled',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'menucase-social-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const bucket=await createLocalBucket(dir),worker=app({},sectionCategories),env={BUCKET:bucket,OWNER_TELEGRAM_ID:'111'};
 const put=(k,v)=>bucket.put(k,JSON.stringify(v));
 for(const [slug,id] of [['one','222'],['two','333']])await put('restaurant/'+slug,{slug,name:slug,admins:['telegram:'+id],enabled:true,ordering:{allowed:true}});
 for(const [token,id] of [['a','222'],['b','333'],['c','111']])await put('session/'+createHash('sha256').update(token.repeat(64)).digest('hex'),{telegramId:id,expires:Date.now()+600000});
 const origin='https://menu.test';
 const req=(path,token='',body)=>worker.fetch(new Request(origin+path,{method:body?'POST':'GET',headers:{Origin:origin,...(token?{Cookie:'menu_session='+token.repeat(64)}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),env);
 const guest=async (slug='one')=>(await (await req('/api/restaurants/'+slug)).json()).restaurant;
 const path='/api/manage/one/social-links';
 const settings={reviewsEnabled:true,instagram:{enabled:true,url:'https://www.instagram.com/example/'},google:{enabled:true,url:'https://g.page/r/example/review'},yandex:{enabled:false,url:'https://yandex.uz/maps/org/example/'},gis:{enabled:true,url:''},tripadvisor:{enabled:true,url:'https://www.tripadvisor.com/Restaurant_Review-example'}};
 assert.deepEqual((await guest()).socialLinks,{});
 assert.equal((await req(path,'b',settings)).status,403);
 assert.equal((await req(path,'b')).status,403);
 assert.equal((await req(path,'a',settings)).status,200);
 assert.deepEqual((await guest()).socialLinks,{instagram:settings.instagram.url,google:settings.google.url,tripadvisor:settings.tripadvisor.url});
 assert.deepEqual((await guest('two')).socialLinks,{});
 assert.deepEqual((await (await req('/api/manage/one/appearance','a')).json()).restaurant.socialLinks,settings);
 for(const url of ['javascript:alert(1)','http://instagram.com/example','https://instagram.com.evil.test/example','https://instagram.com@evil.test/','https://user@instagram.com/','https://instagram.com:444/']){
  assert.equal((await req(path,'a',{...settings,instagram:{enabled:true,url}})).status,400);
 }
 assert.equal((await req(path,'a',{...settings,google:{enabled:true,url:'https://maps.app.goo.gl/example'}})).status,200);
 assert.equal((await req(path,'c',{...settings,reviewsEnabled:false})).status,200);
 assert.deepEqual((await guest()).socialLinks,{instagram:settings.instagram.url});
 assert.equal((await req(path,'a',{...settings,instagram:{enabled:false,url:settings.instagram.url},yandex:{enabled:true,url:settings.yandex.url},gis:{enabled:true,url:'https://go.2gis.com/example'}})).status,200);
 assert.deepEqual((await guest()).socialLinks,{google:settings.google.url,yandex:settings.yandex.url,gis:'https://go.2gis.com/example',tripadvisor:settings.tripadvisor.url});
 assert.equal((await (await req('/api/manage/one/ordering','a')).json()).settings.allowed,true);
 assert.equal((await req(path,'a',{...settings,instagram:{enabled:true,url:''},google:{enabled:false,url:settings.google.url},tripadvisor:{enabled:false,url:settings.tripadvisor.url}})).status,200);
 assert.deepEqual((await guest()).socialLinks,{});
});
test('review window and button labels exist in every menu language',async()=>{
 const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 const code=src.slice(src.indexOf('const reviewPlatforms='),src.indexOf('function externalSocialLink('));
 const {socialWords,reviewPlatformNames,reviewPlatformLogos}=new Function(code+';return {socialWords,reviewPlatformNames,reviewPlatformLogos};')();
 assert.deepEqual(Object.keys(reviewPlatformLogos),['google','yandex','gis','tripadvisor']);
 for(const key of ['google','yandex','gis']) assert.match(reviewPlatformLogos[key],/^data:image\/png;base64,iVBORw0KGgo/);
 assert.match(reviewPlatformLogos.tripadvisor,/^data:image\/svg\+xml,/);
 for(const lang of ['ru','uz','en','tg','tr','zh','es']){
  assert.equal(socialWords[lang].length,4);assert.ok(socialWords[lang].every(Boolean));assert.equal(Object.keys(reviewPlatformNames[lang]).length,4);
 }
});
test('guest buttons and dialog display only configured links, open externally and close',async()=>{
 const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
 const code=src.slice(src.indexOf('const reviewPlatforms='),src.indexOf('function socialEditor('));
 let active=null;
 function el(tag,text='',className=''){
  const node={tag,text,className,children:[],dataset:{},append(...nodes){this.children.push(...nodes);for(const n of nodes)n.parent=this;},prepend(...nodes){this.children.unshift(...nodes);for(const n of nodes)n.parent=this;},setAttribute(){},querySelector(sel){return this.children.find(n=>'.'+n.className===sel)??null;},addEventListener(name,cb){this[name+'Handler']=cb;},showModal(){this.open=true;active=this;},close(){this.open=false;active=null;this.closeHandler?.();},remove(){if(this.parent)this.parent.children=this.parent.children.filter(n=>n!==this);}};
  Object.defineProperty(node,'childElementCount',{get(){return this.children.length;}});return node;
 }
 const heading=el('div'),doc={body:el('body')};
 const restaurant={socialLinks:{}};
 const {renderSocialLinks}=new Function('element','link','button','$','document','restaurant','languageCode','adminPage','slug','dishId',code+';return {renderSocialLinks};')(
 el,(label,url)=>Object.assign(el('a',label),{href:url}),(label,run,cls)=>Object.assign(el('button',label,cls),{run}),sel=>sel==='.menu-heading'?heading:sel==='.review-dialog[open]'?active:null,doc,restaurant,'en',false,'one',null);
 renderSocialLinks();assert.equal(heading.children.length,0);
 restaurant.socialLinks={instagram:'https://instagram.com/example',google:'https://g.page/example/review',yandex:'https://yandex.uz/maps/org/example/',gis:'https://2gis.uz/example',tripadvisor:'https://www.tripadvisor.com/Restaurant_Review-example'};
 renderSocialLinks();
 const bar=heading.children[0];assert.equal(bar.children.length,2);
 const [inst,review]=bar.children;assert.equal(inst.target,'_blank');assert.equal(inst.rel,'noopener noreferrer');assert.equal(review.text,'Leave a review');
 review.run();assert.equal(active.open,true);
 const list=active.children[2];assert.deepEqual(list.children.map(n=>n.text),['Google Maps','Yandex Maps','2GIS','Tripadvisor']);
 assert.deepEqual(list.children.map(n=>n.href),[restaurant.socialLinks.google,restaurant.socialLinks.yandex,restaurant.socialLinks.gis,restaurant.socialLinks.tripadvisor]);
 for(const [i,key] of ['google','yandex','gis','tripadvisor'].entries()){
  const icon=list.children[i].children[0];assert.equal(icon.tag,'img');assert.equal(icon.alt,'');assert.ok(icon.className.includes('review-platform-logo-'+key));assert.match(icon.src,/^data:image\//);
 }
 assert.ok(list.children.every(n=>n.target==='_blank'&&n.rel==='noopener noreferrer'));
 active.children[3].run();assert.equal(active,null);
 restaurant.socialLinks={instagram:restaurant.socialLinks.instagram};renderSocialLinks();assert.equal(heading.children[0].children.length,1);
 restaurant.socialLinks={};renderSocialLinks();assert.equal(heading.children.length,0);
});
