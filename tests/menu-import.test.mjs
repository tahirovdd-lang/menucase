import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {app} from '../server.mjs';
import {createLocalBucket} from '../local-bucket.mjs';
import {sectionCategories,sectionTranslations} from '../public/languages.js';

const src=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const parse=new Function('sectionCategories','sectionTranslations',src.slice(src.indexOf('const orderAmount='),src.indexOf('const cartKey='))+src.slice(src.indexOf('function parseMenuImport('),src.indexOf('function categorySelect('))+';return parseMenuImport;')(sectionCategories,sectionTranslations);
const heading='Категория\tНазвание\tЦена\tОписание\tКоличество\tЕдиницы измерения\n';
const sample=parse(heading+'Супы\tБорщ\t55000\t\t\t\nПицца (30 см)\tМаргарита\t85000\t\t\t\nМучное\tСамса\t12000\t\t1\tштука\nКальян\tКлассический\t150000');
test('Excel import parses and validates titles, categories, portion sizes and exact prices',()=>{
 assert.equal(sample.length,4);
 assert.equal(sample[1].name,'Маргарита (30 см)');
 assert.equal(sample[2].description,'1 шт.');
 assert.equal(sample[3].category,'other');
 assert.equal(sample[0].price,55000);
 assert.throws(()=>parse(heading+'Неизвестно\tБорщ\t55000'));
 assert.throws(()=>parse(heading+'Супы\tБорщ\t0'));
 assert.throws(()=>parse(heading+'Супы\tБорщ\t55000\nСупы\tБорщ\t55000'));
});
test('import requires venue access; validates all rows before write; does not duplicate or overwrite',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'menu-import-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 const bucket=await createLocalBucket(dir),worker=app({},sectionCategories),env={BUCKET:bucket,OWNER_TELEGRAM_ID:'111'};
 const put=(k,v)=>bucket.put(k,JSON.stringify(v));
 await put('restaurant/guzar',{slug:'guzar',name:'Guzar',admins:['telegram:222'],enabled:true});
 const token='a'.repeat(64),wrong='b'.repeat(64);
 for(const [id,key] of [['222',token],['333',wrong]])await put('session/'+createHash('sha256').update(key).digest('hex'),{telegramId:id,expires:Date.now()+600000});
 const origin='https://menu.test';
 const run=(items,key)=>worker.fetch(new Request(origin+'/api/manage/guzar/import-menu',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:'menu_session='+key},body:JSON.stringify({items})}),env);
 assert.equal((await run(sample,wrong)).status,403);
 assert.equal((await run([...sample,{...sample[0],section:'unknown'}],token)).status,400);
 assert.equal((await bucket.list({prefix:'item/guzar/'})).objects.length,0);
 const first=await run(sample,token);assert.equal(first.status,201);assert.equal((await first.json()).created,4);
 const second=await (await run(sample,token)).json();assert.equal(second.created,0);assert.equal(second.skipped.length,4);
 const conflict=await (await run([{...sample[0],price:1}],token)).json();assert.equal(conflict.conflicts.length,1);
 const stored=(await bucket.list({prefix:'item/guzar/'})).objects;
 assert.equal(stored.length,4);
 const entries=await Promise.all(stored.map(async obj=>(await bucket.get(obj.key)).json()));
 assert.equal(entries.find(item=>item.name==='Борщ').price,'55000 сум');
});

test('business lunches and combos import into distinct top-level categories',()=>{
 const rows=parse('Категория\tНазвание\tЦена\tОписание\nБизнес-ланч\tКомбо 1\t65000\tОливье, куриная лапша\nКомбо\tСемейный набор\t120000\tПицца и напитки');
 assert.deepEqual(rows.map(x=>[x.category,x.section,x.price]),[['business-lunch','',65000],['combo','',120000]]);
});

test('import recognizes business lunch labels with nonbreaking hyphens and other dashes',()=>{
 for(const label of ['Бизнес-ланч','Бизнес‑ланч','Бизнес – ланч','Бизнес ланч','Бизнесланч','Бизнес-ланчи','business lunch','business-lunch','\u200bБизнес-ланч']){
   const [row]=parse('Категория\tНазвание\tЦена\tОписание\n'+label+'\tКомбо 1\t65000\tОливье, куриная лапша');
   assert.equal(row.category,'business-lunch');assert.equal(row.price,65000);
 }
 assert.throws(()=>parse('Категория\tНазвание\tЦена\nНеизвестная\tКомбо 1\t65000'),/неизвестная категория/);
 assert.throws(()=>parse('Категория\tНазвание\tЦена\nБизнес-ланч\tКомбо 1\tнет'),/неверная цена/);
 assert.throws(()=>parse('Категория\tНазвание\tЦена\nБизнес-ланч\t\t65000'),/отсутствует название/);
});

test('pizza size columns and nutrition are parsed without duplicate cards',()=>{
 const [pizza]=parse('Категория\tНазвание\tЦена\t25 см\t30 см\t35 см\tКалории\tБелки\tЖиры\tУглеводы\nПицца\tМилли пицца\t80000\t80000\t115000\t150000\t268\t12\t12\t28');
 assert.deepEqual(pizza.sizes,{'25':80000,'30':115000,'35':150000});
 assert.deepEqual(pizza.nutrition,{calories:268,protein:12,fat:12,carbs:28});
 assert.throws(()=>parse('Категория\tНазвание\tЦена\t25 см\nСупы\tБорщ\t10000\t5000'));
});
