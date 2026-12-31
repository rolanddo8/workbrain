// One-command acceptance check. Never opens the real WorkBrain database or physical microphones.
import {spawn,execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {once} from 'node:events';
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const dataDir=resolve(process.env.DATA_DIR||join(root,'data'));
const records=[];
let temp;
let server,browser,client;
function note(name,status,detail){records.push({name,status,detail});console.log(`[${status.toUpperCase()}] ${name}: ${detail}`)}
async function step(name,fn){try{note(name,'pass',await fn())}catch(e){note(name,'fail',String(e.message||e).slice(0,300))}}
const skip=(name,reason)=>note(name,'skip',reason);
function check(ok,message){if(!ok)throw Error(message)}
async function until(fn,ms=15000){const end=Date.now()+ms;let last;while(Date.now()<end){try{const value=await fn();if(value)return value}catch(e){last=e}await delay(200)}throw Error('Timed out waiting for '+(last?.message||'readiness'))}
function run(cmd,args,opts={}){return execFileSync(cmd,args,{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe'],...opts})}
export function wavPCM(buffer){
  check(buffer.length>=44&&buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WAVE','Invalid WAV fixture');
  let pcm=null,format=null;
  for(let off=12;off+8<=buffer.length;){const id=buffer.toString('ascii',off,off+4),size=buffer.readUInt32LE(off+4),start=off+8;check(start+size<=buffer.length,'Truncated WAV fixture');if(id==='fmt '&&size>=16)format={type:buffer.readUInt16LE(start),channels:buffer.readUInt16LE(start+2),rate:buffer.readUInt32LE(start+4),bits:buffer.readUInt16LE(start+14)};if(id==='data')pcm=buffer.subarray(start,start+size);off=start+size+(size%2)}
  check(format?.type===1&&format.channels===1&&format.rate===16000&&format.bits===16&&pcm?.length>0&&pcm.length%2===0,'Expected 16kHz mono PCM16 WAV');return pcm;
}
function findBrowser(){return [process.env.WORKBRAIN_TEST_CHROME,'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge','/Applications/Chromium.app/Contents/MacOS/Chromium',join(process.env.HOME||'','Applications/Google Chrome.app/Contents/MacOS/Google Chrome')].find(p=>p&&existsSync(p))}
async function startServer(){
  const isolated=join(temp,'db');mkdirSync(isolated);
  const modelDir=join(dataDir,'models');if(existsSync(modelDir))symlinkSync(modelDir,join(isolated,'models'),'dir');
  server=spawn(process.execPath,['server.mjs'],{cwd:root,env:{...process.env,DATA_DIR:isolated,PORT:'0',OLLAMA_MODEL:'',OLLAMA_EMBED_MODEL:'',WORKBRAIN_CONTEXT_TOKEN:''},stdio:['ignore','pipe','pipe']});
  let base,stdout='';server.stdout.on('data',d=>{stdout+=String(d);const m=stdout.match(/http:\/\/localhost:(\d+)/);if(m)base='http://127.0.0.1:'+m[1]});server.stderr.resume();
  return until(()=>base,10000);
}
async function launchBrowser(executable,base){
  const profile=join(temp,'chrome');mkdirSync(profile);
  browser=spawn(executable,['--headless=new','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--disable-default-apps','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profile,base+'/recorder'],{stdio:'ignore'});
  browser.on('error',()=>{});
  const port=await until(()=>{if(browser.exitCode!==null)throw Error('Chrome exited');const p=join(profile,'DevToolsActivePort');return existsSync(p)&&readFileSync(p,'utf8').split('\n')[0]},15000);
  const page=await until(async()=>{const r=await fetch('http://127.0.0.1:'+port+'/json/list');return (await r.json()).find(t=>t.type==='page'&&t.url.startsWith(base))},15000);
  const debugURL=new URL(page.webSocketDebuggerUrl);check(debugURL.protocol==='ws:'&&['127.0.0.1','localhost'].includes(debugURL.hostname),'Unexpected browser debugger endpoint');const ws=new WebSocket(debugURL);await new Promise((res,rej)=>{const timer=setTimeout(()=>{ws.close();rej(Error('Browser debug connection timed out'))},5000);ws.addEventListener('open',()=>{clearTimeout(timer);res()},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);rej(Error('Browser debug connection failed'))},{once:true})});
  let id=0;const requests=new Map();
  ws.addEventListener('message',({data})=>{const m=JSON.parse(data);const q=requests.get(m.id);if(!q)return;requests.delete(m.id);clearTimeout(q.timer);m.error?q.reject(Error(m.error.message)):q.resolve(m.result)});
  const send=(method,params={})=>new Promise((resolve,reject)=>{const n=++id,timer=setTimeout(()=>{requests.delete(n);reject(Error('Browser command timed out'))},180000);requests.set(n,{resolve,reject,timer});ws.send(JSON.stringify({id:n,method,params}))});
  const evaluate=async expression=>{const r=await send('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
  return {evaluate,close:()=>{ws.close();for(const q of requests.values()){clearTimeout(q.timer);q.reject(Error('Browser closed'))}requests.clear()}};
}
async function closeProcess(p){if(!p||p.exitCode!==null||p.signalCode!==null)return;const done=once(p,'exit').catch(()=>{});p.kill();await Promise.race([done,delay(2000)]);if(p.exitCode===null&&p.signalCode===null){p.kill('SIGKILL');await Promise.race([done,delay(2000)])}}
async function main(){
  console.log('WorkBrain Mac acceptance — synthetic data and fake audio input only. Existing database is untouched.');
  await step('Regression suite',()=>{execFileSync(process.execPath,['--test',...readdirSync(join(root,'tests')).filter(n=>n.endsWith('.test.mjs')).map(n=>'tests/'+n)],{cwd:root,timeout:120000,stdio:'inherit'});return 'All automated tests passed.'});
  if(process.platform==='darwin')await step('BlackHole device installed',()=>{const json=run('/usr/sbin/system_profiler',['SPAudioDataType','-json']);check(/blackhole/i.test(json),'BlackHole not detected by macOS. Check Audio MIDI Setup.');return 'BlackHole detected; actual audio routing still requires a short input check.'});
  else skip('BlackHole device installed','macOS required.');
  const assets=['tinyasr.wasm','silero_vad.onnx.gz','en-ru-uk.tzf.gz'].every(n=>existsSync(join(dataDir,'models','tinyasr',n)));
  if(assets)note('English TinyASR assets','pass','Expected local files are present. Inference tested separately.');else skip('English TinyASR assets','Run bash scripts/setup-tinyasr.sh en first.');
  const executable=findBrowser();
  if(!executable){skip('Real Chromium UI test','Install approved Chrome/Edge or set WORKBRAIN_TEST_CHROME.');skip('TinyASR inference','Requires supported browser and local English assets.');return}
  let base;
  await step('Isolated browser startup',async()=>{base=await startServer();client=await launchBrowser(executable,base);return 'Temporary browser profile and database started.'});
  if(!client){skip('Recorder UI','Browser unavailable.');skip('TinyASR inference','Browser unavailable.');return}
  const ev=client.evaluate;
  await step('Recorder UI / fake audio',async()=>{
    await until(()=>ev("document.readyState==='complete' && !!document.getElementById('discover')"));
    await ev("document.getElementById('consent').checked=true; document.getElementById('discover').click()");
    await until(()=>ev("!document.getElementById('discover').disabled && document.getElementById('mic-device').options.length>1"));
    await ev("document.getElementById('system-device').value='';document.getElementById('mic-device').selectedIndex=1;document.getElementById('engine').value='none';document.getElementById('start').click()");
    await until(()=>ev("!document.getElementById('stop').disabled"));await delay(1600);
    await ev("document.getElementById('stop').click()");
    await until(()=>ev("!document.getElementById('discard').disabled && document.getElementById('downloads').children.length===1"));
    await ev("document.getElementById('discard').click()");
    check(await ev("document.getElementById('downloads').children.length===0"),'Discard did not clear fake audio');
    return 'Real browser captured a fake microphone, stopped, and discarded temporary audio.';
  });
  if(!assets){skip('TinyASR live / second pass','English model not installed.');return}
  if(process.platform!=='darwin'){skip('TinyASR live / second pass','macOS say and afconvert needed for synthetic fixture.');return}
  await step('TinyASR real model / live and second pass',async()=>{
    const aiff=join(temp,'speech.aiff'),wav=join(temp,'speech.wav');
    const voices=run('/usr/bin/say',['-v','?']).split('\n').map(line=>line.match(/^(.+?)\s+(en_[A-Z]{2})\s+#/)).filter(Boolean);
    const voice=voices.find(v=>v[1].trim()==='Samantha')||voices.find(v=>v[1].trim()==='Alex')||voices[0];
    check(voice,'No installed English macOS speech voice found.');
    run('/usr/bin/say',['-v',voice[1].trim(),'-o',aiff,'The example service processes orders. We agreed to review the test. I will document the retry policy.']);
    run('/usr/bin/afconvert',['-f','WAVE','-d','LEI16@16000','-c','1',aiff,wav]);
    const pcm=wavPCM(readFileSync(wav));const b64=pcm.toString('base64');
    const result=await ev(`(async()=>{const {ASRClient,joinWords,timedSegments,toVTT}=await import('/asr.js');const raw=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0));const view=new DataView(raw.buffer);const pcm=new Int16Array(raw.length/2);for(let i=0;i<pcm.length;i++)pcm[i]=view.getInt16(i*2,true);const chunks=[];for(let i=0;i<pcm.length;i+=3200)chunks.push(pcm.slice(i,i+3200));const c=new ASRClient();try{await c.init('en');for(const chunk of chunks){const samples=Float32Array.from(chunk,x=>x/32768);c.stream.apply(await c.request('audio',{samples},[samples.buffer]))}const live=await c.stop();const refined=await c.secondPass(chunks);const vtt=toVTT(timedSegments({microphone:refined}));const initial=toVTT(timedSegments({microphone:live}));return {live:joinWords(live),refined:joinWords(refined),vtt,initial,durationMs:Math.ceil(pcm.length/16)}}finally{c.close()}})()`);
    check(result.live.trim()&&result.refined.trim(),'Model returned empty speech');
    check(/example|service|orders|review|retry|test/i.test(result.refined),'Synthetic transcript did not contain expected words');
    const response=await fetch(base+'/api/meetings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:'Synthetic diagnostic',date:'2026-01-01',consent:true,sourceFormat:'vtt',transcript:result.vtt,recording:{provider:'tinyasr',language:'en',pass:'second-pass',durationMs:result.durationMs,sources:['microphone'],recordingConsent:true,initialLiveTranscript:result.initial}})});
    check(response.ok,'Synthetic transcript import failed: '+response.status);const m=await response.json();check(m.transcript===result.vtt,'Transcript persistence mismatch');
    return 'Actual local WASM model produced live and refined text; imported into temporary SQLite. Synthetic phrase only.';
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  temp=mkdtempSync(join(tmpdir(),'workbrain-mac-check-'));
  try{await main()}catch(e){note('Diagnostic runner','fail',String(e.message||e).slice(0,300))}
  finally{
    client?.close();await closeProcess(browser);await closeProcess(server);rmSync(temp,{recursive:true,force:true});
    skip('Physical BlackHole / microphone routing','Manual: confirm consent, select devices, run the five-second level test.');
    const dir=join(root,'data','test-reports');mkdirSync(dir,{recursive:true,mode:0o700});const path=join(dir,'mac-check-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json');writeFileSync(path,JSON.stringify({platform:process.platform,version:process.version,results:records},null,2),{mode:0o600});
    console.log('\n'+records.filter(r=>r.status==='pass').length+' PASS, '+records.filter(r=>r.status==='fail').length+' FAIL, '+records.filter(r=>r.status==='skip').length+' SKIP. Local report: '+path);
    process.exitCode=records.some(r=>r.status==='fail')?1:0;
  }
}
