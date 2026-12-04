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

let active=false;
let child=null;

// No public listener, one CPU inference process at a time, with a hard deadline.
async function translate(texts,target,{background=false}={}) {
  if(!ready() || active) return [];
  active=true;
  try {
    return await new Promise(resolve=>{
      const values=texts.map(()=>'');
      let pending='';
      let finished=false;
      let timer;
      child=spawn(python,[script],{
        env:{PATH:process.env.PATH,LANG:'C.UTF-8',MENUCASE_MODEL_PATH:model,OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1',
          MKL_NUM_THREADS:'1',PYTHONUNBUFFERED:'1'},
        stdio:['pipe','pipe','pipe']
      });
      const inference=child;
      const done=()=>{
        if(finished) return;
        finished=true;
        clearTimeout(timer);
        child=null;
        resolve(values);
      };
      let timedOut=false;
      timer=setTimeout(()=>{timedOut=true;inference.kill('SIGKILL');},background?120000:40000);
      inference.stdout.setEncoding('utf8');
      inference.stdout.on('data',chunk=>{
        pending+=chunk;
        if(pending.length>16000){inference.kill('SIGKILL');return;}
        const lines=pending.split('\n');
        pending=lines.pop();
        for(const line of lines) {
          try {
            const {index,value}=JSON.parse(line);
            if(Number.isInteger(index) && index>=0 && index<values.length && typeof value==='string')
              values[index]=value;
          } catch {}
        }
      });
      // Drain diagnostic output without leaking dish text or flooding main logs.
      inference.stderr.resume();
      inference.stdin.on('error',()=>{});
      inference.on('error',done);
      inference.on('close',code=>{
        const count=values.filter(Boolean).length;
        if(timedOut) console.warn('MenuCase: local translation timeout',target,count+'/'+values.length);
        else if(code!==0 || !count) console.warn('MenuCase: local translation worker',target,'exit='+code,count+'/'+values.length);
        else if(background) console.log('MenuCase: local translation',target,count+'/'+values.length);
        done();
      });
      inference.stdin.end(JSON.stringify({texts,target}));
    });
  } finally {active=false;}
}

function stop(){child?.kill('SIGKILL');}
const busy=()=>active;
export {ready,translate,stop,busy};

