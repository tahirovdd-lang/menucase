import {mkdir,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';

// Preserve existing hexadecimal filenames. Use a bounded digest for keys that
// exceed Linux's 255-byte filename limit, including durable translation jobs.
const filename=key=>{
  const legacy=Buffer.from(key).toString('hex')+'.json';
  return legacy.length<=255 ? legacy : 'h-'+createHash('sha256').update(key).digest('hex')+'.json';
};

export async function createLocalBucket(directory) {
  await mkdir(directory,{recursive:true});
  const path=key=>join(directory,filename(key));
  const operations=new Map();
  return {
    async get(key) {
      try {
        const record=JSON.parse(await readFile(path(key),'utf8'));
        if(record.key!==undefined && record.key!==key) throw new Error('Storage key mismatch');
        const {content,type,etag}=record;
        const bytes=Buffer.from(content,'base64');
        return {body:bytes,httpMetadata:{contentType:type},etag,json:async()=>JSON.parse(bytes.toString('utf8'))};
      } catch(error) {
        if(error.code!=='ENOENT') throw error;
        return null;
      }
    },
    async put(key,value,{httpMetadata,onlyIf}={}) {
      const bytes=Buffer.from(await new Response(value).arrayBuffer());
      const previous=operations.get(key)??Promise.resolve();
      const operation=previous.catch(()=>{}).then(async()=>{
        const current=onlyIf && await this.get(key);
        if((onlyIf?.etagDoesNotMatch==='*' && current) || (onlyIf?.etagMatches && current?.etag!==onlyIf.etagMatches)) return null;
        const etag=createHash('sha256').update(bytes).digest('hex');
        // The temporary name must also fit NAME_MAX, even for old-format keys.
        const temporary=join(directory,'.tmp-'+randomUUID());
        try {
          await writeFile(temporary,JSON.stringify({key,content:bytes.toString('base64'),type:httpMetadata?.contentType,etag}));
          await rename(temporary,path(key));
        } finally {
          await rm(temporary,{force:true});
        }
        return {etag};
      });
      operations.set(key,operation);
      try {return await operation;}
      finally {if(operations.get(key)===operation) operations.delete(key);}
    },
    async delete(key) {await rm(path(key),{force:true});},
    async list({prefix=''}) {
      const keys=new Set();
      for(const file of await readdir(directory)) {
        if(/^(?:[a-f0-9]{2})+\.json$/.test(file)) {
          const key=Buffer.from(file.slice(0,-5),'hex').toString('utf8');
          if(key.startsWith(prefix)) keys.add(key);
        } else if(/^h-[a-f0-9]{64}\.json$/.test(file)) {
          let record;
          try {record=JSON.parse(await readFile(join(directory,file),'utf8'));}
          catch(error) {if(error.code==='ENOENT') continue;throw error;}
          if(typeof record.key!=='string' || filename(record.key)!==file) throw new Error('Invalid hashed storage key');
          if(record.key.startsWith(prefix)) keys.add(record.key);
        }
      }
      return {objects:[...keys].map(key=>({key}))};
    }
  };
}
