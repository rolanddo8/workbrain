import {createHash} from 'node:crypto';
import {transcriptLines,provenanceForSpan} from './meeting.mjs';
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const norm=s=>String(s||'').toLowerCase().trim();
const rules=[
  ['bos',/\b(?:boss|bee oh ess)\b/gi,/\b(?:booking|request|order|service|token|orchestrat\w*|idempotency|system|api)\b/i],
  ['bf',/\b(?:bee eff|bee f)\b/gi,/\b(?:booking|fulfil\w*|team|order|service)\b/i],
  ['dcoi',/\b(?:dee see oh eye|d c o i)\b/gi,/\b(?:team|project|service|system|work)\b/i],
  ['esky',/\b(?:es key|e sky)\b/gi,/\b(?:service|booking|request|order|system|api)\b/i]
];
function annotation(m,entity,start,end,origin,lines=transcriptLines(m.transcript,m.sourceFormat)){
  const quote=m.transcript.slice(start,end);
  const id=createHash('sha256').update(JSON.stringify([m.id,entity.id,start,end,quote])).digest('hex').slice(0,24);
  return {id,entityId:entity.id,entityName:entity.name,quote,start,end,origin,state:'pending',version:0,history:[],evidence:{start,end,meetingId:m.id,...provenanceForSpan(lines,start,end)}};
}
export function suggestCorrections(m,entities){
  const prior=m.corrections||[],seen=new Set(prior.map(c=>c.id)),result=[...prior];
  if(!m.recording)return result;
  const lines=transcriptLines(m.transcript,m.sourceFormat);
  for(const line of lines){
    for(const [alias,pattern,context] of rules){
      const entity=entities.find(e=>[e.id,e.name,...(e.aliases||[])].some(t=>norm(t)===alias));
      if(!entity||!context.test(line.text))continue;
      const raw=m.transcript.slice(line.start,line.end);
      for(const match of raw.matchAll(pattern)){
        if([entity.name,...(entity.aliases||[])].some(t=>norm(t)===norm(match[0])))continue;
        const c=annotation(m,entity,line.start+match.index,line.start+match.index+match[0].length,'suggested',lines);
        if(!seen.has(c.id)){seen.add(c.id);result.push(c)}
        if(result.length>=100)return result;
      }
    }
  }
  return result;
}
export function addCorrection(m,input,entities){
  if(!m.recording)fail(400,'Term annotations are available on recorded meetings.');
  if(input?.revision!==m.revision)fail(409,'Meeting changed; reload before annotating.');
  const entity=entities.find(e=>e.id===input.entityId),quote=input.quote;
  if(!entity||typeof quote!=='string'||quote.length>120||!quote.trim())fail(400,'Choose a glossary entity and exact spoken text.');
  const lines=transcriptLines(m.transcript,m.sourceFormat),matches=[];
  for(const line of lines){
    // Only caption content, not timestamp/cue metadata or the source label.
    const raw=m.transcript.slice(line.start,line.end),contentStart=raw.indexOf(line.text);if(contentStart<0)continue;
    let start=contentStart-1;while((start=raw.indexOf(quote,start+1))>=0){matches.push(line.start+start);if(matches.length>1)break}
    if(matches.length>1)break;
  }
  if(matches.length!==1)fail(400,'Exact text must appear uniquely in spoken content; use a longer excerpt.');
  const c=annotation(m,entity,matches[0],matches[0]+quote.length,'manual',lines);
  const prior=m.corrections||[];if(prior.length>=100)fail(400,'Term annotation limit reached');
  if(prior.some(x=>x.id===c.id))fail(409,'This annotation already exists');
  return {...m,revision:m.revision+1,corrections:[...prior,c]};
}
export function reviewCorrection(m,id,input,now=new Date().toISOString()){
  const prior=m.corrections||[],c=prior.find(x=>x.id===id);
  if(!c)fail(404,'Term annotation not found');
  if(input?.version!==c.version)fail(409,'Annotation changed; reload before reviewing');
  if(!['pending','accepted','rejected'].includes(input.state))fail(400,'Invalid term review state');
  const event={state:input.state,version:c.version+1,at:now};
  return {...m,revision:m.revision+1,corrections:prior.map(x=>x.id===id?{...x,...event,history:[...x.history,event]}:x)};
}
