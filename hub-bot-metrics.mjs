import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export async function botMetricsResponse(req,res,url,env=process.env){
 const reply=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data))};
 if(req.method!=='GET')return reply(405,{error:'Method not allowed'});
 const secret=String(env.HUB_METRICS_TOKEN||'');
 const auth=String(req.headers.authorization||'');
 if(secret.length<32)return reply(503,{error:'Not configured'});
 const expected=Buffer.from('Bearer '+secret),supplied=Buffer.from(auth);
 if(expected.length!==supplied.length||!timingSafeEqual(expected,supplied))return reply(401,{error:'Unauthorized'});
 const from=url.searchParams.get('from'),to=url.searchParams.get('to');
 if(!validDay(from)||!validDay(to)||from>to||Date.parse(to)-Date.parse(from)>31*86400000)return reply(400,{error:'Invalid range'});
 let db;
 try{
  const {DatabaseSync}=await import('node:sqlite');
  db=new DatabaseSync(join(env.MENUCASE_DATA_DIR||'/app/data','hub-bot-metrics.sqlite3'),{readOnly:true});
  const active=db.prepare('SELECT COUNT(DISTINCT user_key) AS n FROM bot_events WHERE day BETWEEN ? AND ?').get(from,to).n;
  const newUsers=db.prepare('SELECT COUNT(DISTINCT e.user_key) AS n FROM bot_events e JOIN bot_users u ON e.user_key=u.user_key WHERE e.day BETWEEN ? AND ? AND u.first_day BETWEEN ? AND ?').get(from,to,from,to).n;
  const starts=db.prepare('SELECT COUNT(*) AS n FROM bot_events WHERE day BETWEEN ? AND ? AND is_start=1').get(from,to).n;
  const trackedTotal=db.prepare('SELECT COUNT(*) AS n FROM bot_users').get().n;
  return reply(200,{from,to,activeUsers:active,newUsers,returningUsers:active-newUsers,starts,trackedTotal});
 }catch{return reply(503,{error:'Metrics storage unavailable'})}
 finally{try{db?.close()}catch{}}
}
