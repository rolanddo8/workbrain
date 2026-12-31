import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, statSync, createReadStream } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { importMetadata, consentConfirmed, confirmConsent, transcriptLines, updateActionTracking } from './meeting.mjs';
import { suggestCorrections,addCorrection,reviewCorrection } from './corrections.mjs';
import { checkToken, tokenConfigured, updateReferences, readDeveloperContext } from './developer.mjs';
import { createOllamaChat, generateSummary, generateAnswer } from './llm.mjs';
import { HybridRetriever, createOllamaEmbedder } from './semantic.mjs';
import { enrichMeeting, reviewClaim, validDate } from './review.mjs';
import { seedEntities, processTranscript, searchContext } from './engine.mjs';

const root=dirname(fileURLToPath(import.meta.url));
const dataDir=resolve(process.env.DATA_DIR || join(root,'data'));
mkdirSync(dataDir,{recursive:true,mode:0o700});
const db=new DatabaseSync(join(dataDir,'workbrain.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS entities(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meetings(id TEXT PRIMARY KEY, payload TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS context_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,at TEXT NOT NULL,operation TEXT NOT NULL,outcome TEXT NOT NULL,source_count INTEGER);`);
const upsert=(table,item)=>db.prepare(`INSERT INTO ${table} (id,payload) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload`).run(item.id,JSON.stringify(item));
const list=table=>db.prepare(`SELECT payload FROM ${table} ORDER BY rowid DESC`).all().map(x=>JSON.parse(x.payload));
const get=(table,id)=>{const row=db.prepare(`SELECT payload FROM ${table} WHERE id=?`).get(id);return row?JSON.parse(row.payload):null};
const remove=(table,id)=>db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
const allState=()=>({meetings:list('meetings'),entities:list('entities')});
const availableState=()=>({meetings:list('meetings').filter(consentConfirmed),entities:list('entities')});
if(!db.prepare("SELECT value FROM config WHERE key='seeded'").get()){
  db.exec('BEGIN');
  try { for(const e of seedEntities) upsert('entities',e);db.prepare("INSERT INTO config VALUES ('seeded','yes')").run();db.exec('COMMIT'); } catch(e){db.exec('ROLLBACK');throw e}
}
// Migrate older local records in place; never rewrite the transcript.
for (const m of list('meetings')) {
  let migrated=m;
  if(!m.revision)migrated=enrichMeeting(m);
  // A legacy free-form model summary is not a validated citation source.
  if(m.processingMode==='local-model+heuristics'&&!Object.hasOwn(m,'generatedSummary')){
    migrated={...migrated,legacyGeneratedSummary:m.summary,summary:processTranscript(m,list('entities')).summary,generatedSummary:null,processingMode:'heuristic',summaryGeneration:{mode:'heuristic',reason:'legacy-unvalidated'}};
  }
  if(!m.consent)migrated={...migrated,sourceFormat:m.sourceFormat||'text',sourceName:m.sourceName||null,consent:{state:'legacy-unconfirmed',at:null}};
  if(migrated!==m)upsert('meetings',migrated);
}
const model=process.env.OLLAMA_MODEL?.trim() || '';
let chat=null;
try {if(model)chat=createOllamaChat(model);} catch{/* unsafe or unsupported model name; deterministic fallback */}
const localAI=Boolean(chat);
const storeModelSummary=process.env.OLLAMA_STORE_SUMMARY!=='0';
const embeddingModel=process.env.OLLAMA_EMBED_MODEL?.trim()||'';
let embed=null;
try {if(embeddingModel)embed=createOllamaEmbedder(embeddingModel);} catch{/* report unavailable; never send to unsupported model */}
const retriever=new HybridRetriever({embed,model:embeddingModel||null});

const contextToken=process.env.WORKBRAIN_CONTEXT_TOKEN||'';
const contextEnabled=tokenConfigured(contextToken);
const allowUnreviewed=process.env.WORKBRAIN_ALLOW_UNREVIEWED==='1';
function audit(operation,outcome,count=null){
  db.prepare('INSERT INTO context_audit(at,operation,outcome,source_count) VALUES(?,?,?,?)').run(new Date().toISOString(),operation,outcome,count);
  db.exec('DELETE FROM context_audit WHERE id NOT IN (SELECT id FROM context_audit ORDER BY id DESC LIMIT 500)');
}
const json=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
function error(status,message){throw Object.assign(new Error(message),{status})}
function str(v,label,max,required=true){if(typeof v!=='string'||(required&&!v.trim())||v.length>max) error(400,`${label}: enter ${required?'1–':'up to '}${max} characters.`);return v.trim()}
async function body(req){let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>3_000_000)error(413,'Request too large');chunks.push(c)};try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{error(400,'Invalid JSON body')}}
function entityInput(x,id){
  const name=str(x.name,'Name',160),type=str(x.type,'Type',80),description=str(x.description??'','Description',3000,false);
  const raw=Array.isArray(x.aliases)?x.aliases:typeof x.aliases==='string'?x.aliases.split(','):[];
  if(raw.length>60)error(400,'Too many aliases');
  const aliases=[...new Set(raw.map(a=>str(a,'Alias',120)).filter(Boolean))];
  if(list('entities').some(e=>e.id!==id&&e.name.toLowerCase()===name.toLowerCase()))error(409,'An entity with that name already exists.');
  return {id,name,type,aliases,description};
}
async function analyze(m,entities){
  const result=processTranscript(m,entities);
  const base={...result,generatedSummary:null,legacyGeneratedSummary:null,processingMode:'heuristic',summaryGeneration:{mode:'heuristic',reason:localAI?'disabled':model?'local-model-unavailable':'not-configured'}};
  if(localAI&&storeModelSummary){
    try{
      const generatedSummary=await generateSummary(chat,m,entities);
      return {...base,generatedSummary,processingMode:'local-model+heuristics',summaryGeneration:{mode:'local-model',model}};
    }catch{return {...base,summaryGeneration:{mode:'heuristic',reason:'model-unavailable-or-invalid'}};}
  }
  return base;
}
function fallbackAnswer(sources,query){
  if(!sources.length)return 'No relevant evidence was found in your saved work context. Import a meeting or add a glossary entry, then try again. No answer has been inferred.';
  const evidence=sources.slice(0,6).map((s,i)=>`[${i+1}] ${s.title}${s.date?' ('+s.date+')':''}${s.status?' ['+s.status+']':''} ${s.reviewState?'('+s.reviewState+')':'(unreviewed source)'}: ${s.text}`).join('\n\n');
  return `Relevant saved context for “${query}”:\n\n${evidence}\n\nUse these sources to verify the current decision and identify open questions. This local retrieval mode does not generate new AI reasoning. Enable an optional local model for grounded brainstorming and code suggestions.`;
}
const routes={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/app.js':'app.js','/recorder':'recorder.html','/recorder.css':'recorder.css','/recorder.js':'recorder.js','/capture.js':'capture.js','/pcm-worklet.js':'pcm-worklet.js','/asr.js':'asr.js','/asr-worker.js':'asr-worker.js'};
const mime={'index.html':'text/html; charset=utf-8','style.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8','recorder.html':'text/html; charset=utf-8','recorder.css':'text/css; charset=utf-8','recorder.js':'text/javascript; charset=utf-8','capture.js':'text/javascript; charset=utf-8','pcm-worklet.js':'text/javascript; charset=utf-8','asr.js':'text/javascript; charset=utf-8','asr-worker.js':'text/javascript; charset=utf-8'};
const server=http.createServer(async(req,res)=>{
  try {
    const u=new URL(req.url,'http://localhost'),p=u.pathname,method=req.method;
    const host=req.headers.host||'';
    if(!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host))error(403,'Local requests only');
    if(req.headers.origin&&!['http://'+host,'https://'+host].includes(req.headers.origin))error(403,'Cross-origin requests are not allowed');
    const asset=p.match(/^\/asr-assets\/(tinyasr\.wasm|silero_vad\.onnx\.gz|en-ru-uk\.tzf\.gz|vi\.tzf\.gz)$/);
    if(method==='GET'&&asset){
      const path=join(dataDir,'models','tinyasr',asset[1]);
      let info;try{info=statSync(path)}catch{error(404,'Local TinyASR asset not installed')}
      if(!info.isFile()||info.size>200_000_000)error(404,'Invalid local TinyASR asset');
      res.writeHead(200,{'Content-Type':asset[1].endsWith('.wasm')?'application/wasm':'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});const stream=createReadStream(path);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());return stream.pipe(res);
    }
    if(method==='GET'&&routes[p]){
      res.writeHead(200,{'Content-Type':mime[routes[p]],'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'"+(['/recorder','/asr-worker.js'].includes(p)?" 'wasm-unsafe-eval'":"")+"; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",'X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
      return res.end(readFileSync(join(root,'public',routes[p])));
    }
    if(method==='GET'&&p==='/api/state')return json(res,200,allState());
    if(method==='GET'&&p==='/api/status')return json(res,200,{mode:localAI?'local-model-configured':'heuristic',model:localAI?model:null,storage:'SQLite',network:'loopback only',retrievalMode:embed?'hybrid-configured':'lexical',embeddingModel:embeddingModel||null,storeModelSummary,chatConfigured:localAI,contextEnabled,contextAllowUnreviewed:allowUnreviewed});
    if(method==='GET'&&p==='/api/export'){
      res.setHeader('Content-Disposition','attachment; filename="workbrain-export.json"');return json(res,200,{...allState(),exportedAt:new Date().toISOString(),schemaVersion:4});
    }
    if(p==='/api/context/search'||p==='/api/context/audit'){
      const operation=p.endsWith('search')?'search':'audit';
      if(!contextEnabled)error(404,'Developer context API is disabled');
      if(!checkToken(req.headers.authorization,contextToken)){audit(operation,'denied');error(401,'Invalid developer context token');}
      if(operation==='search'&&method==='POST'){
        try{const input=await body(req);const result=readDeveloperContext({state:availableState(),input,allowUnreviewed});audit('search','success',result.sources.length);return json(res,200,result);}
        catch(e){audit('search','rejected');throw e;}
      }
      if(operation==='audit'&&method==='GET'){
        const entries=db.prepare('SELECT at,operation,outcome,source_count AS sourceCount FROM context_audit ORDER BY id DESC LIMIT 100').all();
        audit('audit','success');return json(res,200,{entries});
      }
      error(405,'Method not allowed');
    }
    if(method==='POST'&&p==='/api/entities'){
      const e=entityInput(await body(req),randomUUID());upsert('entities',e);retriever.clear();return json(res,201,e);
    }
    const entityRoute=p.match(/^\/api\/entities\/([^/]+)$/);
    if(entityRoute&&['PUT','DELETE'].includes(method)){
      const id=entityRoute[1];if(!get('entities',id))error(404,'Entity not found');
      if(method==='DELETE'){remove('entities',id);retriever.clear();return json(res,200,{ok:true})}
      const e=entityInput(await body(req),id);upsert('entities',e);retriever.clear();return json(res,200,e);
    }
    if(method==='POST'&&p==='/api/meetings'){
      const x=await body(req);
      const metadata=importMetadata(x);
      const m={...metadata,id:randomUUID(),title:str(x.title,'Title',200),date:str(x.date,'Date',32),transcript:(str(x.transcript,'Transcript',1_000_000),x.transcript),createdAt:new Date().toISOString()};
      if(!/^\d{4}-\d{2}-\d{2}$/.test(m.date)||Number.isNaN(Date.parse(m.date))||new Date(m.date).toISOString().slice(0,10)!==m.date)error(400,'Date must be YYYY-MM-DD');
      if(m.sourceFormat!=='text'&&!transcriptLines(m.transcript,m.sourceFormat).length)error(400,'No valid timed cues found in transcript');
      if(m.recording){
        const permitted=new Set(m.recording.sources.map(s=>s==='system'?'System audio':'Microphone'));
        const validCues=raw=>transcriptLines(raw,'vtt').every(l=>permitted.has(l.speaker)&&l.startMs!==null&&l.endMs!==null&&l.endMs<=m.recording.durationMs+1000);
        if(!validCues(m.transcript)||(m.recording.initialLiveTranscript&&!validCues(m.recording.initialLiveTranscript)))error(400,'Recording cues must match selected audio sources and duration');
      }
      const entities=list('entities');const item=enrichMeeting({...m,...await analyze(m,entities),corrections:suggestCorrections(m,entities)});
      upsert('meetings',item);retriever.clear();return json(res,201,item);
    }
    const correctionRoute=p.match(/^\/api\/meetings\/([^/]+)\/corrections(?:\/([^/]+))?$/);
    if(correctionRoute&&((method==='POST'&&!correctionRoute[2])||(method==='PUT'&&correctionRoute[2]))){
      const input=await body(req),m=get('meetings',correctionRoute[1]);if(!m)error(404,'Meeting not found');if(!consentConfirmed(m))error(403,'Confirm authorization first');
      const updated=method==='POST'?addCorrection(m,input,list('entities')):reviewCorrection(m,correctionRoute[2],input);
      upsert('meetings',updated);retriever.clear();return json(res,200,updated);
    }
    const consentRoute=p.match(/^\/api\/meetings\/([^/]+)\/consent$/);
    if(consentRoute&&method==='POST'){
      const input=await body(req),m=get('meetings',consentRoute[1]);if(!m)error(404,'Meeting not found');
      const updated=confirmConsent(m,input);upsert('meetings',updated);retriever.clear();return json(res,200,updated);
    }
    const trackingRoute=p.match(/^\/api\/meetings\/([^/]+)\/actions\/([^/]+)\/tracking$/);
    if(trackingRoute&&method==='PUT'){
      const input=await body(req),m=get('meetings',trackingRoute[1]);if(!m)error(404,'Meeting not found');
      const updated=updateActionTracking(m,trackingRoute[2],input);upsert('meetings',updated);retriever.clear();return json(res,200,updated);
    }
    const referenceRoute=p.match(/^\/api\/meetings\/([^/]+)\/references$/);
    if(referenceRoute&&method==='PUT'){
      const input=await body(req),m=get('meetings',referenceRoute[1]);if(!m)error(404,'Meeting not found');
      const updated=updateReferences(m,input);
      upsert('meetings',updated);retriever.clear();return json(res,200,updated);
    }
    const claimRoute=p.match(/^\/api\/meetings\/([^/]+)\/claims\/(knowledge|decisions|actions)\/([^/]+)$/);
    if(claimRoute&&method==='PUT'){
      const [,mid,kind,cid]=claimRoute;
      const input=await body(req);
      const m=get('meetings',mid);
      if(!m)error(404,'Meeting not found');
      const updated=reviewClaim(m,kind,cid,input,list('meetings'));
      upsert('meetings',updated);retriever.clear();return json(res,200,updated);
    }
    const meetRoute=p.match(/^\/api\/meetings\/([^/]+)(\/reprocess)?$/);
    if(meetRoute&&(method==='DELETE'||method==='POST')){
      const id=meetRoute[1],m=get('meetings',id);if(!m)error(404,'Meeting not found');
      if(method==='DELETE'&&!meetRoute[2]){remove('meetings',id);retriever.clear();return json(res,200,{ok:true})}
      if(method==='POST'&&meetRoute[2]){if(!consentConfirmed(m))error(403,'Confirm transcript authorization before reprocessing');const analysis=await analyze(m,list('entities'));const latest=get('meetings',id);if(!latest||latest.revision!==m.revision)error(409,'Meeting changed; retry reprocessing');const updated={...enrichMeeting({...m,...analysis,corrections:suggestCorrections(m,list('entities'))},m),revision:m.revision+1,updatedAt:new Date().toISOString()};upsert('meetings',updated);retriever.clear();return json(res,200,updated)}
    }
    if(method==='POST'&&p==='/api/ask'){
      const {query:q,verifiedOnly=false,asOf=null,lexicalOnly=false,generate=true}=await body(req);const query=str(q,'Question',3000);
      if(typeof generate!=='boolean'||typeof lexicalOnly!=='boolean'||typeof verifiedOnly!=='boolean'||(asOf!==null&&!validDate(asOf)))error(400,'Invalid search filter');
      const generation=retriever.generation;
      let {sources,retrieval}=await retriever.search({query,verifiedOnly,asOf,...availableState()},{lexicalOnly});
      if(generation!==retriever.generation){sources=searchContext({query,verifiedOnly,asOf,...availableState()}).slice(0,8);retrieval={mode:'lexical',reason:'workspace-changed'};}
      let generationInfo={mode:'retrieval',reason:!generate?'requested':model?'local-model-unavailable':'not-configured'};
      if(localAI&&sources.length&&generate){
        const snapshot=retriever.generation;
        try{
          const result=await generateAnswer(chat,query,sources);
          if(snapshot===retriever.generation)return json(res,200,{...result,sources,retrieval,generation:{mode:'local-model',model},mode:'local-model'});
          sources=searchContext({query,verifiedOnly,asOf,...availableState()}).slice(0,8);
          retrieval={mode:'lexical',reason:'workspace-changed'};
          generationInfo={mode:'retrieval',reason:'workspace-changed'};
        }catch{
          if(snapshot!==retriever.generation){sources=searchContext({query,verifiedOnly,asOf,...availableState()}).slice(0,8);retrieval={mode:'lexical',reason:'workspace-changed'};}
          generationInfo={mode:'retrieval',reason:'model-unavailable-or-invalid'};
        }
      }else if(localAI&&generate&&!sources.length) generationInfo={mode:'retrieval',reason:'no-evidence'};
      return json(res,200,{answer:fallbackAnswer(sources,query),sources,retrieval,generation:generationInfo,mode:'retrieval'});
    }
    return json(res,404,{error:'Not found'});
  }catch(e){return json(res,e.status||500,{error:e.status?e.message:'Something went wrong. Check the local server.'})}
});
const port=Number(process.env.PORT||8787);
server.listen(port,'127.0.0.1',()=>console.log(`WorkBrain is running at http://localhost:${server.address().port} (local storage; ${localAI?'optional local LLM configured':'deterministic retrieval mode'})`));
