import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';
import {sectionCategories,sectionTranslations,languages} from '../public/languages.js';

const codes=['uz','en','tg','tr','zh','es'];
const origin='https://menu.test';
const slug='test-restaurant';
const token='a'.repeat(64);
const id='c0f7f861-2e37-4c55-82fb-a1ec64338164';
const words={uz:'Salat',en:'Salad',tg:'Хӯриш',tr:'Salata',zh:'沙拉',es:'Ensalada'};

function fixture(sectionIds=[]) {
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
  const worker=app({},sectionIds);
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
  assert.equal(first.names.zh,'沙卡罗布沙拉');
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


test('known titles are repaired without model; existing manual translations and other menu data survive',async()=>{
  const f=fixture();
  await f.initialized;
  f.setReady(false);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('offline');};
  const key='item/'+slug+'/'+id;
  const item=await (await f.bucket.get(key)).json();
  await f.put(key,{...item,names:{uz:'Шакароб',en:'Шакароб',tg:'Шакароб',tr:'Шакароб',zh:'Шакароб',es:'Ensalada de tomate'}});
  // Public menu can show corrected names immediately, without modifying stored data on GET.
  const publicMenu=await (await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env)).json();
  assert.equal(publicMenu.items[0].names.en,'Shakarob salad');
  assert.equal(publicMenu.items[0].names.es,'Ensalada de tomate');
  assert.equal((await (await f.bucket.get(key)).json()).names.en,'Шакароб');
  await f.worker.migrateMenuContent(f.env);
  const saved=await (await f.bucket.get(key)).json();
  assert.deepEqual(saved.names,{uz:'Shakarob',en:'Shakarob salad',tg:'Шакароб',tr:'Şakarob salatası',zh:'沙卡罗布沙拉',es:'Ensalada de tomate'});
  assert.equal(saved.photoId,item.photoId);
  assert.equal(saved.price,item.price);
  assert.equal(saved.description,item.description);
  const manual=await (await f.post('translate',{name:'Плов',target:'en'})).json();
  assert.equal(manual.names.en,'Plov');
  const newItem=await (await f.save({name:'Самса',description:''})).json();
  assert.equal(newItem.item.names.zh,'烤包子');
  assert.equal(newItem.translationQueued,false);
  // Bulk repair works while the model is still unavailable.
  await f.put(key,{...saved,names:{en:'Шакароб',es:'Ensalada de tomate'}});
  const bulk=await (await f.post('translate-menu',{})).json();
  assert.equal(bulk.repaired,1);
  assert.equal((await (await f.bucket.get(key)).json()).names.en,'Shakarob salad');
});

test('incorrect non-dictionary names are queued and replaced by local inference',async()=>{
  const f=fixture();
  await f.initialized;
  const key='item/'+slug+'/'+id;
  const item=await (await f.bucket.get(key)).json();
  await f.put(key,{...item,name:'Свежий салат',description:'',names:{uz:'Свежий салат',en:'Свежий салат',tg:'Свежий салат',tr:'Свежий салат',zh:'Свежий салат',es:'Ensalada fresca'}});
  await f.worker.migrateMenuContent(f.env);
  for(let i=0;i<6;i++) await f.worker.processTranslationJob(f.env);
  const saved=await (await f.bucket.get(key)).json();
  assert.equal(saved.names.en,'Salad');
  assert.equal(saved.names.tg,'Хӯриш');
  assert.equal(saved.names.zh,'沙拉');
  assert.equal(saved.names.es,'Ensalada fresca');
});

test('composition and marker labels translate offline for all six target languages, with coordinates and source intact',async()=>{
  const f=fixture();
  await f.initialized;
  f.setReady(false);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('offline');};
  const key='item/'+slug+'/'+id;
  const source='Салат из свежих помидоров, лука и зелени.';
  const item=await (await f.bucket.get(key)).json();
  const markers=[{name:'Помидоры',x:12,y:34},{name:'Лук',x:55,y:67},{name:'Зелень',x:87,y:90}];
  await f.put(key,{...item,description:source,descriptions:Object.fromEntries(codes.map(code=>[code,source])),markers});
  const menu=await (await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env)).json();
  const publicItem=menu.items[0];
  assert.equal(publicItem.descriptions.en,'Salad with fresh tomatoes, onion, herbs.');
  assert.equal(publicItem.descriptions.zh,'沙拉：新鲜番茄、洋葱、香草。');
  assert.equal(publicItem.markers[1].names.es,'Cebolla');
  assert.equal(publicItem.markers[1].x,55);
  assert.equal(publicItem.markers[1].y,67);
  await f.worker.migrateMenuContent(f.env);
  const saved=await (await f.bucket.get(key)).json();
  assert.equal(saved.description,source);
  assert.equal(saved.photoId,item.photoId);
  for(const code of codes) {
    assert.ok(saved.descriptions[code] && saved.descriptions[code]!==source);
    assert.ok(saved.markers.every(marker=>marker.names[code]));
  }
  const manual=await (await f.post('translate',{name:'Шакароб',description:'Состав: помидоры, лук, зелень',target:'en'})).json();
  assert.equal(manual.descriptions.en,'Ingredients: tomatoes, onion, herbs');
  const savedNew=await (await f.save({name:'Шакароб',description:source,markers:JSON.stringify(markers)})).json();
  assert.equal(savedNew.item.markers[0].names.en,'Tomatoes');
  assert.equal(savedNew.translationQueued,false);
  // An unknown ingredient must not disappear in a partial dictionary result.
  const unknown=await (await f.post('translate',{name:'Шакароб',description:'Состав: помидоры, неизвестный овощ',target:'en'})).json();
  assert.deepEqual(unknown.descriptions,{});
});

test('full descriptions and unknown markers are repaired through local model batches, preserving valid existing translations',async()=>{
  const f=fixture();
  await f.initialized;
  const key='item/'+slug+'/'+id;
  const item=await (await f.bucket.get(key)).json();
  const source='Приготовлено по домашнему рецепту';
  const labels=['Авторская заправка','Домашняя приправа','Особый гарнир'];
  await f.put(key,{...item,description:source,descriptions:{en:source,es:'Preparado según una receta casera'},
    markers:labels.map((name,i)=>({name,x:i,y:20,names:{en:name}}))});
  const outputs={
    uz:['Uy retsepti asosida tayyorlangan','Maxsus sous','Uy ziravori','Maxsus garnir'],
    en:['Prepared using a homemade recipe','Signature dressing','Homemade seasoning','Special side dish'],
    tg:['Аз рӯйи дастури хонагӣ омода шудааст','Хӯриши махсус','Ҳанути хонагӣ','Гарнири махсус'],
    tr:['Ev tarifine göre hazırlanmıştır','Özel sos','Ev baharatı','Özel garnitür'],
    zh:['按家庭食谱烹制','特色酱汁','自制调料','特色配菜'],
    es:['Preparado según una receta casera','Aderezo de la casa','Condimento casero','Guarnición especial']
  };
  f.env.LOCAL_TRANSLATE=async(texts,target)=>{
    assert.ok(texts.length<=2);
    return texts.map(text=>outputs[target][[source,...labels].indexOf(text)]??words[target]);
  };
  await f.worker.migrateMenuContent(f.env);
  for(let i=0;i<18;i++) await f.worker.processTranslationJob(f.env);
  const saved=await (await f.bucket.get(key)).json();
  assert.deepEqual(saved.descriptions,Object.fromEntries(codes.map(code=>[code,outputs[code][0]])));
  for(let i=0;i<labels.length;i++) {
    assert.equal(saved.markers[i].name,labels[i]);
    for(const code of codes) assert.equal(saved.markers[i].names[code],outputs[code][i+1]);
  }
});

test('drink and alcohol subcategories are localized and saved without modifying existing menu data',async()=>{
  const ids=Object.values(sectionCategories).flat();
  assert.equal(new Set(ids).size,ids.length);
  for(const lang of Object.keys(languages)) for(const section of ids) assert.ok(sectionTranslations[lang][section]);
  const f=fixture(sectionCategories);
  const drink=await f.save({name:'Чай',category:'drinks',section:'tea',description:''});
  assert.equal(drink.status,201);
  const {item:tea}=await drink.json();
  assert.equal(tea.section,'tea');
  assert.equal(tea.category,'drinks');
  const wine=await f.save({name:'Вино',category:'alcohol',section:'wine',description:''});
  assert.equal(wine.status,201);
  const {item:alcohol}=await wine.json();
  assert.equal(alcohol.section,'wine');
  assert.equal((await f.save({name:'Чай',category:'drinks',section:'wine'},tea.id)).status,400);
  assert.equal((await f.save({name:'Вино',category:'alcohol',section:'coffee'},alcohol.id)).status,400);
  assert.equal((await f.save({name:'Салат',category:'food',section:'salads'})).status,201);
  const moved=await f.save({name:'Чай',category:'drinks',section:'',description:''},tea.id);
  assert.equal(moved.status,201);
  assert.equal((await moved.json()).item.section,undefined);
  const response=await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env);
  const {items}=await response.json();
  assert.equal(items.find(x=>x.id===alcohol.id).section,'wine');
  assert.equal(items.find(x=>x.id===id).name,'Шакароб');
  assert.equal(items.find(x=>x.id===id).photoId,'photo-test');
});

test('reviewed fresh-juice description and previously incorrect marker/title are repaired in all languages',async()=>{
  const f=fixture(sectionCategories);
  await f.initialized;
  f.setReady(false);
  const description='Свежевыжатый сок из спелых сочных апельсинов с ярким цитрусовым ароматом и приятным кисло-сладким вкусом. Без добавления сахара и воды';
  const key='item/'+slug+'/'+id;
  const original=await (await f.bucket.get(key)).json();
  await f.put(key,{...original,name:'Апельсиновый фреш 250ml',category:'drinks',section:'juices',description,
    names:{en:'Orange fresh 250ml',tr:'250 ml.',tg:'250 мл.',es:'Fresa de naranja 250ml',zh:'橙色清新 250ml'},
    descriptions:{},markers:[{name:'апельсин',x:58,y:70,names:{uz:'mandarin',tr:'turuncu',tg:'норанҷӣcolor'}}]});
  await f.worker.migrateMenuContent(f.env);
  const saved=await (await f.bucket.get(key)).json();
  assert.equal(saved.names.en,'Fresh orange juice 250ml');
  assert.equal(saved.names.zh,'鲜榨橙汁 250ml');
  assert.equal(saved.markers[0].names.tr,'Portakal');
  assert.equal(saved.markers[0].x,58);
  for(const code of codes) assert.ok(saved.names[code] && saved.descriptions[code] && saved.markers[0].names[code]);
  assert.equal(saved.description,description);
  assert.equal(saved.photoId,original.photoId);
  assert.equal(saved.price,original.price);
});

test('all five GUZAR lunch combinations translate in every language without the model, including old partial descriptions',async()=>{
  const f=fixture(sectionCategories);
  await f.initialized;f.setReady(false);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('model not ready');};
  const descriptions=[
    'Оливье, куриная лапша, котлета по-киевски, пюре, чай/компот, хлеб.',
    'Винегрет, щи, котлета говяжья, пюре, чай/компот, хлеб.',
    'Цезарь, чечевичный крем-суп, куриное фрикасе, чай/компот, хлеб.',
    'Узбечка, куриная лапша, чахохбили, рис, чай/компот, хлеб.',
    'Витаминный салат, чечевичный крем-суп, жаркое по-домашнему с говядиной, чай/компот, хлеб.'
  ];
  const result=await f.post('import-menu',{items:descriptions.map((description,i)=>({name:'Комбо '+(i+1),description,category:'business-lunch',section:'',price:65000}))});
  assert.equal(result.status,201);
  const entries=(await (await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env)).json()).items.filter(x=>x.category==='business-lunch');
  assert.equal(entries.length,5);
  for(const entry of entries){
    for(const code of codes){
      assert.ok(entry.names[code],entry.name+' name '+code);
      assert.ok(entry.descriptions[code],entry.name+' description '+code);
      assert.equal(entry.translationMissing[code],0,entry.name+' '+code);
      assert.equal(entry.descriptions[code].split(/[,、]/u).length,entry.description.split(',').length);
    }
  }
  const first=entries[0];
  assert.match(first.descriptions.en,/Chicken Kyiv/i);
  assert.match(first.descriptions.en,/bread/i);
  await f.put('item/'+slug+'/'+first.id,{...first,descriptions:{en:'Chicken noodle soup'}});
  await f.worker.migrateMenuContent(f.env);
  const saved=await (await f.bucket.get('item/'+slug+'/'+first.id)).json();
  assert.equal(saved.descriptions.en,first.descriptions.en);
});

test('Russian portion units, translated expansion, shared cache on new saves, and completeness remain reliable',async()=>{
  const f=fixture(sectionCategories);await f.initialized;
  const drink=await (await f.save({name:'Апельсиновый фреш 250 мл',description:'1 шт.',category:'drinks',section:'juices'})).json();
  assert.equal(drink.item.names.en,'Fresh orange juice 250 ml');
  assert.equal(drink.item.names.zh,'鲜榨橙汁 250 毫升');
  assert.equal(drink.item.descriptions.en,'1 pcs');
  assert.equal(drink.item.descriptions.tg,'1 дона');
  assert.ok(Object.values(drink.item.translationMissing).every(n=>n===0));
  const source='Авторский напиток с ореховым ароматом';
  const values={uz:'Yongʻoq iforli ichimlik',en:'Original drink with a nut aroma',tg:'Нӯшокии махсус бо бӯи чормағз',tr:'Fındık aromalı özel içecek',zh:'坚果香味特色饮品',es:'Bebida de autor con aroma de frutos secos'};
  f.env.LOCAL_TRANSLATE=async(texts,target)=>texts.map(()=>values[target].repeat(20));
  const preview=await (await f.post('translate',{name:'Чай',description:source})).json();
  assert.ok(preview.descriptions.en.length>500);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('new save must reuse existing translation');};
  const saved=await (await f.save({name:'Чай',description:source})).json();
  for(const code of codes) assert.equal(saved.item.translationMissing[code],0);
  assert.equal(saved.translationQueued,false);
  assert.equal(saved.item.descriptions.en,preview.descriptions.en);
});

test('real Guzar borscht regression: repair all languages and every ingredient without inference',async()=>{
  const f=fixture(sectionCategories);await f.initialized;f.setReady(false);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('offline');};
  const key='item/'+slug+'/'+id;
  const original=await (await f.bucket.get(key)).json();
  const description='Традиционный наваристый борщ с нежной говядиной, свёклой и свежими овощами. Обладает насыщенным рубиновым цветом, приятной кислинкой и богатым домашним вкусом';
  const markers=['Говядина','свёкла','белокочанная капуста','морковь','репчатый лук','зелень','Сметана'].map((name,i)=>({name,x:i,y:20,names:{}}));
  await f.put(key,{...original,name:'Борщ',names:{},description,descriptions:{en:'Traditional boiled borscht with tender beef, beetroot and fresh vegetables. Has a rich ruby color, pleasant acidity and rich home flavor',uz:'mol goʻshti, rediska va yangi sabzavotlar bilan anʼanaviy qaynatilgan borsh. Uning rangi romdir.'},markers});
  await f.worker.migrateMenuContent(f.env);
  const item=(await (await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env)).json()).items[0];
  for(const code of codes) {
    assert.equal(item.translationMissing[code],0,code);
    assert.ok(item.descriptions[code].length>(code==='zh'?30:60),code);
    assert.ok(item.markers.every(m=>m.names[code]));
  }
  assert.match(item.descriptions.uz,/lavlagi/);
  assert.match(item.descriptions.en,/hearty/);
  assert.equal(item.markers[1].names.en,'Beetroot');
  assert.equal(item.markers[2].names.zh,'白卷心菜');
  assert.equal(item.description,description);
  assert.equal(item.photoId,original.photoId);
  assert.equal(item.markers[2].x,2);
});

test('unknown multi-sentence descriptions resume from durable partial translations after a failed batch',async()=>{
  const f=fixture();await f.initialized;
  const key='item/'+slug+'/'+id;
  const old=await (await f.bucket.get(key)).json();
  const first='Приготовлено по особому рецепту.';
  const second='Подаётся в горячем виде.';
  const third='Отличается пряным ароматом.';
  const source=[first,second,third].join(' ');
  await f.put(key,{...old,name:'Чай',names:{},description:source,descriptions:{}});
  f.env.LOCAL_TRANSLATE=async(texts,target)=>{
    assert.ok(texts.length<=2);
    return texts.map(part=>part===first?(target==='en'?'Prepared using a special recipe.':words[target]):'');
  };
  // One successful fragment and two failures must never be exposed as complete.
  let res=await (await f.post('translate',{name:'Чай',description:source,target:'en'})).json();
  assert.deepEqual(res.descriptions,{});
  const seen=[];
  f.env.LOCAL_TRANSLATE=async(texts,target)=>{
    seen.push(...texts);
    return texts.map(part=>({[second]:'Served hot.',[third]:'Has a spicy aroma.'}[part]??''));
  };
  res=await (await f.post('translate',{name:'Чай',description:source,target:'en'})).json();
  assert.deepEqual(seen,[second,third]);
  assert.equal(res.descriptions.en,'Prepared using a special recipe. Served hot. Has a spicy aroma.');
  const saved=await (await f.save({name:'Чай',description:source})).json();
  assert.equal(saved.item.descriptions.en,res.descriptions.en);
  assert.equal(saved.item.translationMissing.en,0);
});

test('mixed known and unknown ingredient list retains all ingredients and only infers unknown entry',async()=>{
  const f=fixture();await f.initialized;
  const source='Состав: свёкла, белокочанная капуста, домашняя приправа';
  const seen=[];
  f.env.LOCAL_TRANSLATE=async(texts,target)=>{seen.push(...texts);return texts.map(()=> 'Homemade seasoning');};
  const result=await (await f.post('translate',{name:'Борщ',description:source,target:'en'})).json();
  assert.deepEqual(seen,['домашняя приправа']);
  assert.equal(result.descriptions.en,'Ingredients: Beetroot, White cabbage, Homemade seasoning');
});

test('all 47 names missing on production Guzar resolve in all six target languages without the model',async()=>{
  const f=fixture(sectionCategories);await f.initialized;f.setReady(false);
  f.env.LOCAL_TRANSLATE=async()=>{throw new Error('model offline');};
  const missing=[
    'Запеченная тыква с ростбифом','Жиз-биз из корейки с картофелем фри (1 кг)','Бефстроганов','Рибай (за 100 г)',
    'Креветка с рукколой','Соба с курицей','Соба с говядиной','4 сыра (30 см)','Ветчина грибы (30 см)','Мясная BBQ (30 см)',
    'Пепперони (30 см)','Фирменная пицца «GUZAR» (30 см)','Пицца «ФРИ» (30 см)','Цезарь с курицей (30 см)','Кальцоне (30 см)',
    'Стейк сендвич с курицей','Стейк сендвич с говяжьей вырезкой','Мини бургер','Чизбургер','Дабл чизбургер',
    'Картофель по-деревенски','Овощи гриль','Рис отварной','Картофель с грибами','Кутаб с мясом','Кутаб с сыром',
    'Самса с мясом','Самса с тыквой','Хачапури по-аджарски','Овощной букет','Мясное ассорти','Фруктовое ассорти',
    'Маринованное ассорти','Сельдь по-русски','Биточки куриные с картофельным пюре','Куриные наггетсы','Стрипсы куриные',
    'Сырники творожные','Блинчики с топпингом (шоколадный, клубничный)','Десерт в ассортименте','Штрудель',
    'Французские крепы (с вишней, с бананом и орехами)','Чизкейк орео','Ореховый пирог','Шоколадный фондан',
    'Легкий и средний в ассортименте','Крепкий в ассортименте'
  ];
  assert.equal(missing.length,47);
  for(const [i,name] of missing.entries()) {
    const itemId='00000000-0000-4000-8000-'+String(i+100).padStart(12,'0');
    await f.put('item/'+slug+'/'+itemId,{id:itemId,name,description:'',names:{},descriptions:{},category:'food',price:'50000',created:i+2});
  }
  await f.worker.migrateMenuContent(f.env);
  const menu=await (await f.worker.fetch(new Request(origin+'/api/restaurants/'+slug),f.env)).json();
  for(const item of menu.items.filter(i=>missing.includes(i.name))) {
    for(const lang of codes) assert.equal(item.translationMissing[lang],0,item.name+' / '+lang);
    assert.equal(item.price,'50000');
  }
  const pizza=menu.items.find(i=>i.name==='4 сыра (30 см)');
  assert.equal(pizza.names.en,'4 cheeses (30 cm)');
  const ribeye=menu.items.find(i=>i.name==='Рибай (за 100 г)');
  assert.equal(ribeye.names.en,'Ribeye steak (per 100 g)');
  const newDish=await (await f.save({name:'Пепперони (40 см)',description:''})).json();
  assert.equal(newDish.item.names.en,'Pepperoni (40 cm)');
  assert.ok(Object.values(newDish.item.translationMissing).every(n=>n===0));
});
