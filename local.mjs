import {createServer} from 'node:http';
import {botMetricsResponse} from './hub-bot-metrics.mjs';
import {Readable} from 'node:stream';
import {createLocalBucket} from './local-bucket.mjs';
import {fileURLToPath} from 'node:url';
import {buildRevision} from './build.mjs';
import {ready as translatorReady,translate as localTranslate,stop as stopTranslator,busy as translatorBusy} from './local-translation.mjs';

const {default:worker} = await import('./dist/server/index.js');
const directory=process.env.MENUCASE_STORAGE_DIR || fileURLToPath(new URL('./.menu-data/',import.meta.url));
const bucket=await createLocalBucket(directory);

const env={...process.env,BUCKET:bucket,LOCAL_TRANSLATE:localTranslate,TRANSLATOR_READY:translatorReady,TRANSLATOR_BUSY:translatorBusy};
let menuContentMigrated=false;
let nextTranslationReconcile=0;
let translationTimer;
let queueStopped=false;
let lastQueueError="";
let lastQueueErrorAt=0;
async function processTranslationQueue() {
  if(queueStopped) return;
  let delay=2500;
  try {
    if(!menuContentMigrated) {
      await worker.migrateMenuContent(env);
      menuContentMigrated=true;
      console.log('MenuCase: translation queue initialized');
      nextTranslationReconcile=Date.now()+30000;
    }
    // Repair missing jobs after a transient disk error or interrupted save.
    if(Date.now()>=nextTranslationReconcile) {
      await worker.reconcileMenuTranslations(env);
      nextTranslationReconcile=Date.now()+30000;
    }
    // Skip already-translated steps without waiting a full timer interval.
    const tickStarted=Date.now();
    for(let step=0;step<12 && translatorReady() && !translatorBusy();step++) {
      if(!await worker.processTranslationJob(env)) {delay=2500;break;}
      delay=75; // Continue immediately after productive work, not at the next 2.5 s tick.
      if(Date.now()-tickStarted>1000) break;
    }
  } catch(issue) {
    delay=2500;
    const reason=[issue.code||issue.name,issue.syscall,issue.message?.slice(0,160)].filter(Boolean).join(' ');
    if(reason!==lastQueueError || Date.now()-lastQueueErrorAt>=60000) {
      console.error('MenuCase translation queue:',reason);
      lastQueueError=reason;
      lastQueueErrorAt=Date.now();
    }
  } finally {
    if(!queueStopped) {
      translationTimer=setTimeout(processTranslationQueue,delay);
      translationTimer.unref();
    }
  }
}
translationTimer=setTimeout(processTranslationQueue,250);
translationTimer.unref();
for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{
  queueStopped=true;
  clearTimeout(translationTimer);
  stopTranslator();
  process.exit(0);
});

const port=Number(process.env.PORT ?? process.env.MENU_PORT ?? 4173);
const origin='http://127.0.0.1:'+port;
createServer(async (incoming,outgoing)=>{
  try {
    // Use the explicitly configured public URL as the canonical origin.
    // Some BotHost proxies omit x-forwarded-proto even though the browser uses HTTPS.
    const configuredSite=String(process.env.MENUCASE_SITE_URL ?? '').trim();
    let publicOrigin='';
    try {
      const site=new URL(configuredSite);
      if (site.protocol==='https:' || site.protocol==='http:') publicOrigin=site.origin;
    } catch {}
    const forwardedProto=String(incoming.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    const publicHost=String(incoming.headers['x-forwarded-host'] ?? incoming.headers.host ?? '').split(',')[0].trim();
    const trustedHost=/^[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(publicHost);
    const requestOrigin=publicOrigin || (trustedHost && forwardedProto==='https' ? 'https://'+publicHost : origin);
    const url=new URL(incoming.url,requestOrigin);
    if (url.origin!==requestOrigin) {outgoing.writeHead(400).end();return;}
    if (url.pathname==='/api/hub/bot-metrics') {await botMetricsResponse(incoming,outgoing,url,process.env);return;}
    const init={method:incoming.method,headers:incoming.headers};
    if (!['GET','HEAD'].includes(incoming.method)) {
      init.body=Readable.toWeb(incoming);
      init.duplex='half';
    }
    const response=await worker.fetch(new Request(url,init),env);
    const headers=Object.fromEntries(response.headers);
    const cookies=response.headers.getSetCookie();
    if (cookies.length) headers['set-cookie']=cookies;
    outgoing.writeHead(response.status,headers);
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch {
    outgoing.writeHead(500).end();
  }
}).listen(port,process.env.HOST ?? '127.0.0.1',()=>console.log('MenuCase web · port '+port+' · build '+buildRevision));

