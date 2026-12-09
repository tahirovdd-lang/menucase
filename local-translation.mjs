import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=join(process.env.MENUCASE_DATA_DIR || '/app/data','translator');
const python=join(root,'venv','bin','python');
const model=join(root,'madlad400-3b-mt-q2_k.gguf');
const script=fileURLToPath(new URL('./translation/worker.py',import.meta.url));
const ready=()=>process.env.MENUCASE_LOCAL_TRANSLATION!=='0' &&
  existsSync(join(root,'ready-madlad-v1')) && existsSync(python) && existsSync(model);

let child=null, pending=null, idleTimer=null, sequence=0;
function settle(process,kill=false) {
  if(pending?.process!==process) return;
  const job=pending;pending=null;clearTimeout(job.timer);
  if(kill && child===process) {child=null;process.kill('SIGKILL');}
  if(child===process) {
    idleTimer=setTimeout(()=>{if(!pending&&child===process){child=null;process.kill();}},60000);
    idleTimer.unref();
  }
  job.resolve(job.values);
}
function worker() {
  if(child) return child;
  const process=spawn(python,[script,'--serve'],{
    env:{PATH:globalThis.process.env.PATH,LANG:'C.UTF-8',MENUCASE_MODEL_PATH:model,
      OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',MKL_NUM_THREADS:'1',PYTHONUNBUFFERED:'1'},
    stdio:['pipe','pipe','pipe']
  });
  child=process;
  let buffer='';
  process.stdout.setEncoding('utf8');
  process.stdout.on('data',chunk=>{
    buffer+=chunk;
    if(buffer.length>64000){settle(process,true);return;}
    const lines=buffer.split('\n');buffer=lines.pop();
    for(const line of lines) {
      let message;
      try {message=JSON.parse(line);}catch{continue;}
      if(pending?.process!==process||message.request!==pending.id)continue;
      if(message.done) {
        if(pending.background&&!pending.values.some(Boolean))console.warn('MenuCase: local translation empty',pending.target);
        settle(process);continue;
      }
      if(Number.isInteger(message.index)&&message.index>=0&&message.index<pending.values.length&&typeof message.value==='string')
        pending.values[message.index]=message.value;
    }
  });
  // Capture a bounded diagnostic, not menu text; previously worker failure
  // and OOM exits were indistinguishable from an empty translation.
  let diagnostic='';
  process.stderr.setEncoding('utf8');
  process.stderr.on('data',chunk=>{
    diagnostic=(diagnostic+chunk).slice(-1200);
  });
  process.stdin.on('error',()=>settle(process,true));
  const ended=(code,signal)=>{
    if(pending?.process===process) {
      const reason=diagnostic.split('\n').filter(line=>/MenuCase worker|error|failed|allocat|memory/i.test(line)).slice(-2).join(' ').slice(0,240);
      console.warn('MenuCase: translator worker exited',pending.target,code??'',signal??'',reason);
    }
    if(child===process)child=null;
    settle(process);
  };
  process.on('error',err=>ended(err.code??err.name));
  process.on('close',ended);
  return process;
}

// One private, reusable CPU worker; each request retains a deadline and partial results.
async function translate(texts,target,{background=false}={}) {
  if(!ready()||pending)return [];
  clearTimeout(idleTimer);
  const process=worker();
  return new Promise(resolve=>{
    const id=++sequence;
    const timer=setTimeout(()=>{
      console.warn('MenuCase: local translation timeout',target,pending?.values.filter(Boolean).length+'/'+texts.length);
      settle(process,true);
    },background?150000:40000);
    pending={id,process,resolve,timer,values:texts.map(()=>''),target,background};
    process.stdin.write(JSON.stringify({request:id,texts,target})+'\n');
  });
}
function stop(){
  clearTimeout(idleTimer);
  if(child){const process=child;child=null;process.kill('SIGKILL');settle(process);}
}
const busy=()=>Boolean(pending);
export {ready,translate,stop,busy};
