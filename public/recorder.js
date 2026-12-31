import {CaptureSession,selectedSources,wavBlob,MAX_SECONDS} from './capture.js';
const $=id=>document.getElementById(id);
const controls=['discover','system-device','mic-device','consent','meeting-title','test','start'];
let capture=null,tracks=[],busy=false,started=0,interval=null,testTimeout=null,testing=false,urls=[];
const status=message=>{$('status').textContent=message};
const permission=()=>{if(!$('consent').checked)throw Error('Confirm permission before accessing audio.')};
function sources(){return selectedSources({consent:$('consent').checked,system:$('system-device').value,mic:$('mic-device').value})}
function locked(value){busy=value;for(const id of controls)$(id).disabled=value;$('stop').disabled=!capture||capture.state!=='recording';$('discard').disabled=value||!tracks.length}
function clock(s){return new Date(Math.max(0,s)*1000).toISOString().slice(11,19)}
function reset(){
  for(const url of urls)URL.revokeObjectURL(url);urls=[];tracks=[];$('downloads').replaceChildren();$('levels').replaceChildren();$('timer').textContent='00:00:00';$('discard').disabled=true;
}
function levels(list){$('levels').replaceChildren(...list.map(({kind})=>{const div=document.createElement('div');div.className='record-track';const label=document.createElement('span');label.textContent=kind==='system'?'System audio':'Microphone';const meter=document.createElement('meter');meter.id='level-'+kind;meter.min=0;meter.max=1;meter.value=0;div.append(label,meter);return div}))}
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
  if(busy)return;const list=sources();if(tracks.length&&!confirm('Discard the previous unsaved recording?'))return;
  reset();locked(true);testing=test;levels(list);status(test?'Testing audio inputs…':'Opening audio inputs…');
  capture=new CaptureSession({retain:!test,onLevel:(kind,v)=>{const meter=$('level-'+kind);if(meter)meter.value=Math.min(1,v*4)},onEnded:message=>finish(message)});
  try{
    await capture.open(list);started=performance.now();$('stop').disabled=false;
    status(test?'Input test — speak and play meeting audio.':'Recording — keep this tab open.');
    interval=setInterval(()=>{$('timer').textContent=clock(Math.floor((performance.now()-started)/1000));if(performance.now()-started>=MAX_SECONDS*1000)finish('Recording limit reached.')},250);
    if(test)testTimeout=setTimeout(()=>finish('Input test finished.'),5000);
  }catch(e){capture=null;locked(false);throw e}
}
async function finish(message='Recording stopped.'){
  if(!capture||capture.state!=='recording')return;
  clearInterval(interval);clearTimeout(testTimeout);$('stop').disabled=true;status('Stopping audio…');
  try{
    const result=await capture.stop();if(!testing){
      tracks=result.filter(t=>t.samples);for(const track of tracks){
        const button=document.createElement('button');button.className='secondary';button.textContent='Download '+track.kind+' WAV';
        button.onclick=()=>{const url=URL.createObjectURL(wavBlob(track.chunks));urls.push(url);const a=document.createElement('a');a.href=url;a.download='workbrain-'+track.kind+'.wav';a.click()};$('downloads').append(button);
      }
    }
    status(message+(testing?' No test audio was retained.':' Audio is held in memory until discarded or downloaded.'));
  }finally{capture=null;locked(false)}
}
function action(id,fn){$(id).addEventListener('click',()=>Promise.resolve().then(fn).catch(e=>status(e.message||'Audio operation failed.')))}
action('discover',devices);action('test',()=>start(true));action('start',()=>start(false));action('stop',()=>finish());action('discard',()=>{reset();status('Audio discarded.')});
window.addEventListener('beforeunload',e=>{if(busy||tracks.length){e.preventDefault();e.returnValue=''}});
window.addEventListener('pagehide',()=>{capture?.close();reset()});
