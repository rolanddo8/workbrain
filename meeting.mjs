// Import metadata is explicit; source offsets always refer to original UTF-16 text.
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
export function importMetadata(input,now=new Date().toISOString()){
  if(!input||typeof input!=='object'||input.consent!==true)fail(400,'Confirm you are authorized to record, store and process this transcript locally.');
  const format=input.sourceFormat??'text';
  if(!['text','vtt','srt'].includes(format))fail(400,'Unsupported transcript format');
  const sourceName=input.sourceName??null;
  if(sourceName!==null&&(typeof sourceName!=='string'||sourceName.length>200||!sourceName.trim()||/[\\/\u0000-\u001f]/.test(sourceName)))fail(400,'Invalid source filename');
  const recording=input.recording;
  let details=null;
  if(recording!==undefined){
    if(format!=='vtt'||recording?.recordingConsent!==true||recording.provider!=='tinyasr'||!['en','vi'].includes(recording.language)||!['live','second-pass'].includes(recording.pass)||!Number.isInteger(recording.durationMs)||recording.durationMs<1||recording.durationMs>3600000||!Array.isArray(recording.sources)||recording.sources.length<1||recording.sources.length>2||new Set(recording.sources).size!==recording.sources.length||recording.sources.some(s=>!['system','microphone'].includes(s)))fail(400,'Invalid recording provenance or missing recording authorization');
    const initial=recording.initialLiveTranscript??null;
    if(initial!==null&&(recording.pass!=='second-pass'||typeof initial!=='string'||initial.length>1_000_000||!transcriptLines(initial,'vtt').length))fail(400,'Invalid original live transcript');
    // The selected ASR pass is primary evidence; earlier live transcript is kept separately and is not searched.
    details={provider:'tinyasr',language:recording.language,pass:recording.pass,durationMs:recording.durationMs,sources:[...recording.sources],recordingConsent:true,initialLiveTranscript:initial,attribution:'audio-source-only',audioRetainedByServer:false};
  }
  return {sourceFormat:format,sourceName,consent:{state:'confirmed',at:now,scope:details?'local-recording-and-transcript-processing':'local-transcript-processing'},...(details?{recording:details}:{})};
}
export function consentConfirmed(meeting){return meeting.consent?.state==='confirmed';}
export function confirmConsent(meeting,input,now=new Date().toISOString()){
  if(input?.consent!==true)fail(400,'Explicit authorization is required');
  if(consentConfirmed(meeting))return meeting;
  return {...meeting,consent:{state:'confirmed',at:now,scope:'local-transcript-processing'},revision:meeting.revision+1};
}
function timeMs(value) {
  const pieces=value.replace(',','.').split(':');
  if(pieces.length<2||pieces.length>3)return null;
  const seconds=Number(pieces.pop()),minutes=Number(pieces.pop()),hours=pieces.length?Number(pieces[0]):0;
  if(!Number.isFinite(seconds)||seconds<0||seconds>=60||!Number.isInteger(minutes)||minutes<0||minutes>=60||!Number.isInteger(hours)||hours<0||hours>999)return null;
  return Math.round(((hours*60+minutes)*60+seconds)*1000);
}
const timedCue=/^(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{3})\s+-->\s+(\d{1,3}:\d{2}(?::\d{2})?[.,]\d{3})(?:\s+.*)?$/;
const plainTime=/^\s*\[(\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{3})?)\]\s*/;
function speakerAndText(line){
  const voice=line.match(/^<v\s+([^<>]{1,80})>(.*?)(?:<\/v>)?$/i);
  if(voice)return {speaker:voice[1].trim(),text:voice[2].replace(/<\/v>$/i,'').trim()};
  const label=line.match(/^([\p{L}\p{N}][\p{L}\p{N} ._'-]{0,49}):\s+(.+)$/u);
  // Known conversational labels are not necessarily speaker names.
  if(label&&!/^(action(?: item)?|todo|follow[ -]?up|proposal|decision|final decision|owner)$/i.test(label[1]))return {speaker:label[1],text:label[2]};
  return {speaker:null,text:line};
}
export function transcriptLines(raw,format='text'){
  const result=[];let cue=null,skip=false;
  for(const match of String(raw??'').matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)){
    const original=match[0].replace(/[\r\n]+$/,'');
    const line=original.trim();
    if(!line){cue=null;skip=false;continue;}
    if(format!=='text'){
      if(/^WEBVTT(?:\s|$)/i.test(line)||/^(NOTE(?:\s|$)|STYLE$|REGION$)/.test(line)){skip=true;continue;}
      if(skip)continue;
      const times=line.match(timedCue);
      if(times){const startMs=timeMs(times[1]),endMs=timeMs(times[2]);cue=startMs!==null&&endMs!==null&&endMs>=startMs?{startMs,endMs}:null;continue;}
      if(!cue)continue; // cue IDs, sequence numbers and unsupported metadata are not content.
    }
    const start=match.index+original.indexOf(line),end=start+line.length;
    let startMs=cue?.startMs??null,endMs=cue?.endMs??null;
    const timestamp=plainTime.exec(line);
    if(format==='text'&&timestamp) startMs=timeMs(timestamp[1]);
    const parsed=speakerAndText(timestamp?line.slice(timestamp[0].length):line);
    result.push({start,end,text:parsed.text,speaker:parsed.speaker,startMs,endMs});
  }
  return result;
}
export function provenanceForSpan(lines,start,end){
  let lo=0,hi=lines.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(lines[mid].end<=start)lo=mid+1;else hi=mid;}
  const matching=[];
  for(let i=lo;i<lines.length&&lines[i].start<end;i++)matching.push(lines[i]);
  const speakers=[...new Set(matching.map(l=>l.speaker).filter(Boolean))];
  const starts=matching.map(l=>l.startMs).filter(v=>v!==null);
  const ends=matching.map(l=>l.endMs).filter(v=>v!==null);
  return {speaker:speakers.length===1?speakers[0]:null,speakers,startMs:starts.length?Math.min(...starts):null,endMs:ends.length?Math.max(...ends):null};
}
export function updateActionTracking(meeting,id,input,now=new Date().toISOString()){
  const action=(meeting.actions||[]).find(x=>x.id===id);
  if(!action)fail(404,'Action not found');
  const old=action.tracking||{state:'untracked',version:0,history:[]};
  if(input?.version!==old.version)fail(409,'Action changed; refresh before retrying');
  const {state,assignee='',dueDate=null,note=''}=input;
  if(!['untracked','open','in_progress','done','cancelled'].includes(state))fail(400,'Invalid action tracking state');
  if(typeof assignee!=='string'||assignee.length>120||typeof note!=='string'||note.length>2000||(dueDate!==null&&!validDate(dueDate)))fail(400,'Invalid action owner, due date or note');
  const event={state,assignee:assignee.trim(),dueDate,note:note.trim(),version:old.version+1,at:now};
  const tracking={...event,history:[...old.history,event]};
  return {...meeting,revision:meeting.revision+1,actions:meeting.actions.map(a=>a.id===id?{...a,tracking}:a)};
}
