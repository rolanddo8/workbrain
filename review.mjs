import { createHash } from 'node:crypto';
export const kinds = ['knowledge','decisions','actions'];
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,32);
export const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
const normalized = v => String(v??'').replace(/\s+/g,' ').trim();
function locate(raw, item) {
  if (item.evidence && Number.isInteger(item.evidence.start)&&Number.isInteger(item.evidence.end)&&item.evidence.start>=0&&item.evidence.end>item.evidence.start&&item.evidence.end<=raw.length&&raw.slice(item.evidence.start,item.evidence.end)===item.sourceQuote) return item.evidence;
  const quote=String(item.sourceQuote||'');
  if (!quote) return null;
  let i=raw.indexOf(quote);
  if (i>=0) return raw.indexOf(quote,i+1)<0?{start:i,end:i+quote.length}:null;
  // Legacy extraction collapsed whitespace. Only recover an exact, uniquely identifiable span.
  const pattern=quote.trim().split(/\s+/).map(s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('\\s+');
  if (!pattern) return null;
  const matches=[...raw.matchAll(new RegExp(pattern,'gu'))];
  if(matches.length!==1)return null;
  i=matches[0].index;
  return {start:i,end:i+matches[0][0].length};
}
export function enrichMeeting(meeting, previous=meeting) {
  const raw=meeting.transcript||'';
  const old=new Map(kinds.flatMap(k=>(previous[k]||[]).filter(x=>x?.id).map(x=>[x.id,x])));
  const existingArchive=previous.archivedClaims||[];
  const archived=new Map(existingArchive.map(x=>[x.id,x]));
  const result={...meeting,revision:previous.revision||1};
  const current=new Set();
  for(const kind of kinds){
    result[kind]=(meeting[kind]||[]).map(value=>{
      const item=typeof value==='string'?{text:value}:value;
      const evidence=locate(raw,item);
      const sourceQuote=evidence?raw.slice(evidence.start,evidence.end):item.sourceQuote||null;
      const id=digest([meeting.id,kind,normalized(item.text),evidence?.start??null,evidence?.end??null,normalized(sourceQuote)]);
      current.add(id);
      const prior=old.get(id)||archived.get(id);
      return {...item,id,sourceQuote,evidence: evidence?{...evidence,meetingId:meeting.id}:null,
        review:prior?.review||{state:'unreviewed',version:0,history:[]},...(kind==='actions'?{tracking:prior?.tracking||{state:'untracked',version:0,history:[]}}:{})};
    });
  }
  for(const kind of kinds) for(const item of previous[kind]||[]) {
    if(item.id&&!current.has(item.id))archived.set(item.id,{...item,kind,archivedAt:new Date().toISOString()});
  }
  for(const id of current) archived.delete(id);
  result.archivedClaims=[...archived.values()];
  return result;
}
export function reviewClaim(meeting, kind, id, input, meetings) {
  const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
  const item=meeting[kind]?.find(x=>x.id===id);
  if(!item)fail(404,'Claim not found');
  if(!input||typeof input!=='object'||!['unreviewed','verified','rejected'].includes(input.state))fail(400,'Invalid review state');
  if(input.version!==item.review.version)fail(409,'Review changed; refresh before retrying');
  if(input.state==='verified'&&!item.evidence)fail(400,'Cannot verify a claim without an exact source span');
  const effectiveFrom=input.effectiveFrom||null,effectiveTo=input.effectiveTo||null;
  if((effectiveFrom&&!validDate(effectiveFrom))||(effectiveTo&&!validDate(effectiveTo))||(effectiveFrom&&effectiveTo&&effectiveTo<=effectiveFrom))fail(400,'Invalid effective date range');
  const note=input.note??'';
  if(typeof note!=='string'||note.length>2000)fail(400,'Invalid review note');
  const related=input.related||[];
  if(!Array.isArray(related)||related.length>20)fail(400,'Invalid related claims');
  const known=new Map(meetings.flatMap(m=>kinds.flatMap(k=>(m[k]||[]).map(c=>[c.id,{meeting:m,claim:c}]))));
  const seen=new Set();
  for(const link of related){
    if(!link||!['supersedes','conflicts','duplicate'].includes(link.type)||!known.has(link.claimId)||link.claimId===id||seen.has(link.claimId))fail(400,'Invalid claim relationship');
    if(link.type==='supersedes'&&input.state!=='verified')fail(400,'Only verified claims can supersede another claim');
    if(link.type==='supersedes'&&known.get(link.claimId).claim.review?.state!=='verified')fail(400,'A superseded claim must be verified');
    if(link.type==='supersedes'&&(!effectiveFrom||effectiveFrom<(known.get(link.claimId).claim.review.effectiveFrom||known.get(link.claimId).meeting.date)))fail(400,'Supersession requires a valid later effective date');
    const visits=new Set();
    function reaches(candidate){if(candidate===id)return true;if(visits.has(candidate))return false;visits.add(candidate);return (known.get(candidate)?.claim.review?.related||[]).filter(x=>x.type==='supersedes').some(x=>reaches(x.claimId));}
    if(link.type==='supersedes'&&reaches(link.claimId))fail(400,'Circular supersession');
    seen.add(link.claimId);
  }
  const event={state:input.state,version:item.review.version+1,at:new Date().toISOString(),note:note.trim(),effectiveFrom,effectiveTo,related:related.map(({type,claimId})=>({type,claimId}))};
  const review={...event,history:[...item.review.history,event]};
  return {...meeting,revision:(meeting.revision||1)+1,[kind]:meeting[kind].map(x=>x.id===id?{...x,review}:x)};
}
export function currentClaimIds(meetings, asOf) {
 const candidates=meetings.filter(m=>!asOf||m.date<=asOf).flatMap(m=>kinds.flatMap(k=>(m[k]||[]).map(c=>({m,c}))));
 const date=asOf||new Date().toISOString().slice(0,10);
 const active=candidates.filter(({m,c})=>c.review?.state==='verified'&&(c.review.effectiveFrom||m.date)<=date&&(!c.review.effectiveTo||date<c.review.effectiveTo));
 const superseded=new Set(active.flatMap(({c})=>(c.review.related||[]).filter(x=>x.type==='supersedes').map(x=>x.claimId)));
 return new Set(active.filter(({c})=>!superseded.has(c.id)).map(({c})=>c.id));
}
