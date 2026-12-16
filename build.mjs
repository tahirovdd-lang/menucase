import {sectionCategories,sectionTranslations,languages} from './public/languages.js';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';

// Fail the build rather than deploying a category or subcategory with missing translations.
const supported=['ru','uz','en','tg','tr','zh','es'];
if(Object.keys(languages).length!==supported.length||supported.some(code=>!languages[code]))throw new Error('Expected seven menu languages');
for(const code of supported) {
  for(const [category,sections] of Object.entries(sectionCategories)) {
    if(!languages[code].strings[category]?.trim())throw new Error('Missing category translation: '+code+'/'+category);
    for(const section of sections)if(!sectionTranslations[code]?.[section]?.trim())throw new Error('Missing subcategory translation: '+code+'/'+section);
  }
}
const types = {'yandex_9f2243faebd042c8.html':'text/html','privacy.html':'text/html','terms.html':'text/html','index.html':'text/html','style.css':'text/css','app.js':'text/javascript','languages.js':'text/javascript','flags.js':'text/javascript','qr-encoder.js':'text/javascript'};
const assets = {};
for (const [file,type] of Object.entries(types)) {
  assets['/'+file] = {type:type+'; charset=utf-8',body:await readFile(new URL('./public/'+file,import.meta.url),'utf8')};
}
for (const file of ['dark-slate.webp']) {
  assets['/'+file] = {
    type:'image/webp',
    base64:await readFile(new URL('./public/'+file,import.meta.url),'base64')
  };
}
// Include backend and translator changes so a BotHost rebuild can be
// distinguished even when the browser assets have not changed.
const fingerprint = createHash('sha256').update(JSON.stringify(assets));
for(const file of ['server.mjs','local-translation.mjs','local.mjs','translation/worker.py','translation/glossary.py','translation/prepare.py']) {
  fingerprint.update(await readFile(new URL('./'+file,import.meta.url)));
}
const digest = fingerprint.digest('hex').slice(0,12);
export const buildRevision=digest;
const revision = '?v='+digest;
assets['/index.html'].body = assets['/index.html'].body.replace(/"(\/(?:app\.js|style\.css))"/g, (_,path) => '"'+path+revision+'"');
assets['/app.js'].body = assets['/app.js'].body.replace(/from '(\.\/[^']+\.js)'/g, (_,path) => "from '"+path+revision+"'");

const source = await readFile(new URL('./server.mjs',import.meta.url),'utf8');
const dist = new URL('./dist/',import.meta.url);
await mkdir(new URL('server/',dist),{recursive:true});
await writeFile(new URL('server/index.js',dist),source.replace('export function app','function app')+'\nexport default app('+JSON.stringify(assets)+','+JSON.stringify(sectionCategories)+');\n');

