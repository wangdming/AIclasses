// Called only after class membership, teacher, feature, subject and origin checks.
import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';

const MiB=1024*1024;
const enabled=mode=>process.env.WSWY_OSS_TRANSPORT?.split(',').includes(mode);
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const gatewayPath='/run/wswy-oss/gateway.sock';
const tickets=new Map(),budget=new Map();
const publicBase='https://example-school-assets.oss-cn-shanghai.aliyuncs.com/';
const stats={issued:0,committed:0,receivedBytes:0,reads:0,offeredBytes:0,fallback:0};
let lastLog=0;
function count(key){
  stats[key]++;
  if(Date.now()-lastLog>60000){lastLog=Date.now();console.info(JSON.stringify({event:'oss_transport',...stats}));}
}
export function gateway(action,data,limit=32768){
  return new Promise((resolve,reject)=>{
    const body=Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data));
    const client=http.request({socketPath:gatewayPath,path:'/'+action,method:'POST',
      headers:{'Content-Length':body.length,'Content-Type':'application/json'},
      signal:AbortSignal.timeout(action==='pull'?30000:2000)},res=>{
      const length=Number(res.headers['content-length']);
      if(res.statusCode!==200||!Number.isSafeInteger(length)||length<1||length>limit){
        res.destroy();reject(Error('OSS unavailable'));return;
      }
      let used=0;
      const buf=Buffer.allocUnsafe(length);
      res.on('error',reject);
      res.on('data',chunk=>{
        if(used+chunk.length>length){res.destroy(Error('overflow'));return;}
        chunk.copy(buf,used);used+=chunk.length;
      });
      res.on('end',()=>{
        if(used!==length)return reject(Error('incomplete'));
        try{resolve(action==='pull'?buf:JSON.parse(buf.toString()));}catch(e){reject(e);}
      });
    });
    client.on('error',reject);client.end(body);
  });
}
export async function offerObject(req,res,file,mime,call=gateway){
  if(!enabled('read')||req.isWorker||!req.teacherId||!req.ossClass||req.method!=='GET'||
      req.get?.('x-wswy-transfer')!=='read'||!/^image\/(jpeg|png|webp|heic)$/.test(mime))return false;
  const root='/var/lib/eshuxiushi-grading',dir=path.join(root,'class-images',req.ossClass);
  const parent=req.ossParent&&file&&path.dirname(path.dirname(file))===path.join(root,'parent-homework',req.ossClass);
  if(!file||!parent&&!(path.dirname(file)===dir||path.dirname(path.dirname(file))===dir&&
    path.dirname(file).endsWith('.views')&&/^sheet-v1-[xy]\.jpg$/.test(path.basename(file))))return false;
  try{
    const info=await call('read',{path:path.relative(root,file)});
    if(!validRead(info))return false;
    stats.offeredBytes+=info.size;count('reads');
    res.set({'Cache-Control':'private, no-store','X-Wswy-Transfer':'read'}).json({...info,mime});
    return true;
  }catch{count('fallback');return false;}
}

async function target(req,db,dir,size){
  if(req.ossParent)return {};
  const pdf=/^\/(timed-homework|composition-imports)\/derived-pdf-conversions\/([a-f0-9-]{36})\/chunks\/(\d{1,4})$/.exec(req.path);
  if(pdf){
    const kind=pdf[1]==='timed-homework'?'timed':'composition';
    const file=path.join(dir,'.'+kind+'-pdf-'+pdf[2],'job.json');
    const job=JSON.parse(await fs.readFile(file,'utf8'));
    const index=Number(pdf[3]),chunk=job.chunkBytes??8*MiB;
    if(job.id!==pdf[2]||job.teacherId!==req.teacherId||job.status!=='uploading'||
       Date.now()-job.createdAt>7*86400000||index>=job.chunkCount||
       (kind==='timed'&&job.subject!==(req.homeworkSubject||'chinese'))||
       size!==Math.min(chunk,job.sourceBytes-index*chunk))return null;
    return {kind};
  }
  const batch=/^\/timed-homework\/batches\/([a-f0-9-]{36})\/(photos|references|blank-paper)$/.exec(req.path);
  if(batch){
    if(size>({photos:25,references:10,'blank-paper':20})[batch[2]]*MiB)return null;
    const result=await db.query('SELECT 1 FROM timed_homework_batches WHERE id=$1 AND created_by=$2 AND subject_code=$3',
      [batch[1],req.teacherId,req.homeworkSubject||'chinese']);
    return result.rowCount?{}:null;
  }
  if(req.path==='/timed-homework/blank-template')return {};
  const photo=/^\/(composition-imports|drafts|draft-imports)\/([a-f0-9-]{36})\/(pages|photos)$/.exec(req.path);
  if(!photo)return null;
  const essay=photo[1]==='composition-imports';
  if(essay!==(photo[3]==='photos'))return null;
  const query=essay?'SELECT 1 FROM composition_batches WHERE id=$1 AND created_by=$2':
    'SELECT 1 FROM essay_drafts WHERE id=$1 AND created_by=$2 AND kind=$3';
  const args=[photo[2],req.teacherId];
  if(!essay)args.push(photo[1]==='drafts'?'essay':'batch');
  return (await db.query(query,args)).rowCount?{}:null;
}
function fallback(res){
  count('fallback');
  res.set('X-Wswy-Transfer','fallback').status(503).json({error:'请使用普通上传'});
  return true;
}
export async function directUpload(req,res,db,dir,call=gateway){
  const mode=req.get?.('x-wswy-transfer');
  if(req.method!=='POST'||!['issue','commit'].includes(mode))return false;
  if(!enabled('write')||req.isWorker||!req.teacherId||!req.ossClass||!req.is('application/json'))return fallback(res);
  const who=req.teacherId,now=Date.now(),scope=JSON.stringify([who,req.ossClass,req.homeworkSubject,req.path]);
  try{
    if(mode==='issue'){
      const {size,sha256,name,fields}=req.body;
      if(!Number.isSafeInteger(size)||size<1||size>25*MiB||typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256)||
        typeof name!=='string'||!name||name.length>160||/[\\/\0-\x1f]/.test(name)||!fields||typeof fields!=='object'||Array.isArray(fields)||
        Object.entries(fields).some(([key,v])=>!['slotNo','sequenceNo','fingerprint','composition','sha256','fileName'].includes(key)
          ||typeof v!=='string'||v.length>512))return fallback(res);
      for(const [k,v] of tickets)if(v.until<=now)tickets.delete(k);
      for(const [k,v] of budget)if(v.until<=now)budget.delete(k);
      const usage=budget.get(who)||{count:0,bytes:0,until:now+60000};
      if(tickets.size>=256||usage.count>=240||usage.bytes+size>512*MiB)return fallback(res);
      budget.set(who,usage);
      const route=await target(req,db,dir,size);
      if(!route||route.kind&&fields.sha256!==sha256||usage.count>=240||usage.bytes+size>512*MiB)return fallback(res);
      usage.count++;usage.bytes+=size;budget.set(who,usage);
      const info=await call('issue',{size});
      if(info.url!==publicBase||!/^production\/staging\/[0-9a-f]{64}$/.test(info.fields.key))return fallback(res);
      const ticket=crypto.randomBytes(32).toString('hex');
      tickets.set(ticket,{scope,until:now+600000,size,sha256,name,fields,key:info.fields.key,kind:route.kind});
      count('issued');
      res.set('X-Wswy-Transfer','issue').json({...info,ticket});return true;
    }
    const {ticket}=req.body,entry=tickets.get(ticket);
    if(!entry||entry.scope!==scope||entry.until<=now)return fallback(res);
    tickets.delete(ticket);
    const {key,size,sha256,name,fields,kind}=entry;
    const bytes=await call('pull',{key,size,sha256},size);
    if(bytes.length!==size||sha(bytes)!==sha256||req.aborted||res.destroyed)return fallback(res);
    req.body=Object.assign(Object.create(null),fields);
    req.file={fieldname:'file',size,originalname:Buffer.from(name).toString('latin1')};
    if(kind){
      const tmp=path.join(dir,kind+'-pdf-chunk-'+crypto.randomUUID()+'.bin');
      const cleanup=()=>fs.rm(tmp,{force:true}).catch(()=>{});
      try{await fs.writeFile(tmp,bytes,{flag:'wx',mode:0o600});}
      catch(error){if(error.code!=='EEXIST')await cleanup();throw error;}
      if(res.destroyed||req.aborted){await cleanup();return true;}
      req.file.path=tmp;
      res.once('close',cleanup);
      res.once('finish',cleanup);
    }else req.file.buffer=bytes;
    stats.receivedBytes+=size;count('committed');
    // JSON requests bypass Multer. The existing handler still verifies all business invariants.
    return false;
  }catch{return fallback(res);}
}

const rendered=new Map();
const validRead=info=>info?.url?.startsWith(publicBase+'production/')&&
  (info.url.startsWith(publicBase+'production/objects/v1/')||info.url.startsWith(publicBase+'production/staging/render/'))&&
  /^[a-f0-9]{64}$/.test(info.sha256)&&Number.isSafeInteger(info.size)&&info.size>0;

// A fresh authorization and score lookup still run for every request.
// Only the expensive pixel rendering is reused, never another user's grant.
export async function renderKey(req,file,layout,call=gateway){
  if(!enabled('read')||req.isWorker||!req.teacherId||!req.ossClass||req.method!=='GET'||
     req.get?.('x-wswy-transfer')!=='read')return null;
  try{
    const stat=await fs.stat(file,{bigint:true});
    const key=sha(JSON.stringify([req.ossClass,req.teacherId,req.homeworkSubject,file,
      String(stat.ino),String(stat.ctimeNs),layout]));
    const respond=res=>{
      const entry=rendered.get(key);
      if(!entry||entry.until<=Date.now())return false;
      stats.offeredBytes+=entry.info.size;count('reads');
      res.set({'Cache-Control':'private, no-store','X-Wswy-Transfer':'read',
        'X-Timed-Photo-Width':String(entry.width),'X-Timed-Photo-Height':String(entry.height)})
        .json({...entry.info,mime:'image/png'});
      return true;
    };
    return {respond,async save(marked,res){
      if(!Buffer.isBuffer(marked.image)||marked.image.length>25*MiB)return false;
      try{
        const info=await call('render',marked.image);
        if(!validRead(info)||info.sha256!==sha(marked.image))return false;
        for(const [id,row] of rendered)if(row.until<=Date.now())rendered.delete(id);
        if(rendered.size>=256)rendered.delete(rendered.keys().next().value);
        rendered.set(key,{info,until:Date.now()+60000,width:marked.photoWidth,height:marked.photoHeight});
        return respond(res);
      }catch{count('fallback');return false;}
    }};
  }catch{return null;}
}
