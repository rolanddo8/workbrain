import {CaptureSession,selectedSources,wavBlob,MAX_SECONDS} from './capture.js';
import {ASRClient,timedSegments,toVTT} from './asr.js';
const $=id=>document.getElementById(id);
const controls=['discover','system-device','mic-device','consent','meeting-title','engine','language','test','start','keep-audio'];
let capture=null,tracks=[],busy=false,started=0,interval=null,testTimeout=null,testing=false,urls=[],workers=new Map(),liveFailed=false,finalWords={},finalVTT='',captureLanguage='en',captureEngine='none',initialLiveVTT='',finalPass='',saved=false;
const status=message=>{$('status').textContent=message};
const permission=()=>{if(!$('consent').checked)throw Error('Confirm permission before accessing audio.')};
function sources(){return selectedSources({consent:$('consent').checked,system:$('system-device').value,mic:$('mic-device').value})}
function locked(value){busy=value;for(const id of controls)$(id).disabled=value;$('stop').disabled=!capture||capture.state!=='recording';$('discard').disabled=value||(!tracks.length&&!finalVTT);$('second-pass').disabled=value||!tracks.length||saved;$('download-vtt').disabled=value||!finalVTT;$('save-meeting').disabled=value||!finalVTT||saved}
function clock(s){return new Date(Math.max(0,s)*1000).toISOString().slice(11,19)}
function closeWorkers(){for(const w of workers.values())w.close();workers.clear()}
function reset(){
  closeWorkers();for(const url of urls)URL.revokeObjectURL(url);urls=[];tracks=[];finalWords={};finalVTT='';initialLiveVTT='';finalPass='';saved=false;liveFailed=false;
  $('downloads').replaceChildren();$('levels').replaceChildren();$('live-transcript').replaceChildren();$('transcript-preview').textContent='';$('timer').textContent='00:00:00';$('discard').disabled=true;$('second-pass').disabled=true;$('download-vtt').disabled=true;$('save-meeting').disabled=true;
}
function download(blob,name){const url=URL.createObjectURL(blob);urls.push(url);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>{URL.revokeObjectURL(url);urls=urls.filter(x=>x!==url)},5000)}
function levels(list){$('levels').replaceChildren(...list.map(({kind})=>{const div=document.createElement('div');div.className='record-track';const label=document.createElement('span');label.textContent=kind==='system'?'System audio':'Microphone';const meter=document.createElement('meter');meter.id='level-'+kind;meter.min=0;meter.max=1;meter.value=0;div.append(label,meter);return div}))}
function liveUpdate(kind,text){let el=$('live-'+kind);if(!el){el=document.createElement('pre');el.id='live-'+kind;$('live-transcript').append(el)}el.textContent=(kind==='system'?'System audio: ':'Microphone: ')+text.slice(-6000)}
function showFinal(words,pass){
  const segments=timedSegments(words);if(!segments.length){if(!finalVTT)$('transcript-preview').textContent='No speech recognised.';return false}
  const vtt=toVTT(segments);if(vtt.length>1_000_000)throw Error('Transcript exceeds WorkBrain import limit; export shorter recordings.');
  finalWords=words;finalVTT=vtt;finalPass=pass;if(pass==='live')initialLiveVTT=vtt;$('transcript-preview').textContent=vtt;$('live-transcript').replaceChildren();return true
}
async function devices(){
  permission();if(!navigator.mediaDevices?.getUserMedia)throw Error('Audio capture requires a supported browser on localhost.');
  locked(true);let probe;
  try{
    probe=await navigator.mediaDevices.getUserMedia({audio:true,video:false});const list=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default');
    for(const id of ['system-device','mic-device']){
      const sel=$(id),previous=sel.value;sel.replaceChildren(new Option('Disabled',''),...list.map((d,i)=>new Option(d.label||'Audio input '+(i+1),d.deviceId)));
      if(list.some(d=>d.deviceId===previous))sel.value=previous;
    }
    const blackhole=list.find(d=>/blackhole/i.test(d.label));if(blackhole&&!$('system-device').value)$('system-device').value=blackhole.deviceId;
    status('Choose your sources, then test the audio levels.');
  }finally{probe?.getTracks().forEach(t=>t.stop());locked(false)}
}
async function start(test=false){
  if(busy)return;const list=sources();if((tracks.length||finalVTT)&&!saved&&!confirm('Discard the previous unsaved recording?'))return;
  reset();locked(true);testing=test;levels(list);captureLanguage=$('language').value;captureEngine=test?'none':$('engine').value;
  status(test?'Testing audio inputs…':'Preparing local recording…');
  try{
    if(captureEngine==='tinyasr'){
      status('Loading local TinyASR model…');
      for(const {kind} of list){
        const w=new ASRClient({onUpdate:text=>liveUpdate(kind,text),onFailure:e=>{liveFailed=true;status('Live transcription failed: '+e.message+' Audio capture continues; retry second pass after stopping.')}});workers.set(kind,w);
        await w.init(captureLanguage);
      }
    }
    capture=new CaptureSession({retain:!test,onLevel:(kind,v)=>{const meter=$('level-'+kind);if(meter)meter.value=Math.min(1,v*4)},onPCM:(kind,pcm)=>workers.get(kind)?.push(pcm),onEnded:message=>finish(message)});
    await capture.open(list);started=performance.now();$('stop').disabled=false;
    status(test?'Input test — speak and play meeting audio.':captureEngine==='tinyasr'?'Recording and transcribing locally…':'Recording — keep this tab open.');
    interval=setInterval(()=>{$('timer').textContent=clock(Math.floor((performance.now()-started)/1000));if(performance.now()-started>=MAX_SECONDS*1000)finish('Recording limit reached.')},250);
    if(test)testTimeout=setTimeout(()=>finish('Input test finished.'),5000);
  }catch(e){closeWorkers();capture=null;locked(false);throw e}
}
async function finish(message='Recording stopped.'){
  if(!capture||capture.state!=='recording')return;
  clearInterval(interval);clearTimeout(testTimeout);$('stop').disabled=true;status('Stopping audio…');
  try{
    const result=await capture.stop();if(!testing){
      tracks=result.filter(t=>t.samples);
      for(const track of tracks){
        const button=document.createElement('button');button.className='secondary';button.textContent='Download '+track.kind+' WAV';
        button.onclick=()=>download(wavBlob(track.chunks),'workbrain-'+track.kind+'.wav');$('downloads').append(button);
      }
      if(captureEngine==='tinyasr'&&!liveFailed){
        status('Finalizing live transcription…');
        try{const words={};for(const [kind,w] of workers)words[kind]=await w.stop();if(!liveFailed)showFinal(words,'live')}
        catch(e){liveFailed=true;status('Live transcription incomplete: '+e.message)}
      }
    }
    status(message+(testing?' No test audio was retained.':liveFailed?' Live transcript incomplete; run second pass or export WAV.':' Audio is held in memory until discarded or downloaded.'));
  }finally{closeWorkers();capture=null;locked(false)}
}
async function secondPass(){
  if(busy||saved||!tracks.length)return;permission();locked(true);
  try{
    const words={};for(const track of tracks){
      status('Running local second pass: '+track.kind+'…');
      const w=new ASRClient();workers.set(track.kind,w);await w.init(captureLanguage,false);
      words[track.kind]=await w.secondPass(track.chunks);w.close();workers.delete(track.kind);
    }
    if(showFinal(words,'second-pass'))status('Second pass complete. Review or download the VTT.');
    else status('No speech recognized in second pass. Previous transcript (if any) is unchanged. Check input routing.');
  }finally{closeWorkers();locked(false)}
}
function localDate(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')}
async function saveMeeting(){
  if(busy||saved||!finalVTT)return;permission();const title=$('meeting-title').value.trim();if(!title)throw Error('Enter a meeting title before saving.');
  if(!confirm('Save this ASR transcript locally and extract candidate knowledge?'))return;
  const durationMs=Math.max(1,Math.min(3600000,Math.round(Math.max(...tracks.map(t=>t.samples))/16)));
  const payload={title,date:localDate(),transcript:finalVTT,sourceFormat:'vtt',sourceName:'workbrain-recording.vtt',consent:true,recording:{provider:'tinyasr',language:captureLanguage,pass:finalPass,durationMs,sources:tracks.map(t=>t.kind),recordingConsent:true,initialLiveTranscript:finalPass==='second-pass'?initialLiveVTT||null:null}};
  locked(true);status('Saving transcript and processing knowledge locally…');
  try{
    const res=await fetch('/api/meetings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const result=await res.json();if(!res.ok)throw Error(result.error||'Unable to save meeting.');
    saved=true;
    if(!$('keep-audio').checked){tracks=[];$('downloads').replaceChildren();for(const url of urls)URL.revokeObjectURL(url);urls=[]}
    status('Meeting saved. Open Meetings to review knowledge.'+($('keep-audio').checked?' Temporary audio remains in this tab.':' Temporary audio discarded.'));
  }finally{locked(false)}
}
function action(id,fn){$(id).addEventListener('click',()=>Promise.resolve().then(fn).catch(e=>status(e.message||'Audio operation failed.')))}
action('discover',devices);action('test',()=>start(true));action('start',()=>start(false));action('stop',()=>finish());action('discard',()=>{reset();status('Audio and session transcript discarded.')});
action('second-pass',secondPass);action('save-meeting',saveMeeting);action('download-vtt',()=>{if(finalVTT)download(new Blob([finalVTT],{type:'text/vtt'}),'workbrain-transcript.vtt')});
window.addEventListener('beforeunload',e=>{if(busy||tracks.length||(!saved&&finalVTT)){e.preventDefault();e.returnValue=''}});
window.addEventListener('pagehide',()=>{capture?.close();reset()});
