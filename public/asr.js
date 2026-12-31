// Bounded, independent per-source local worker queues.
export class WordStream{
  constructor(){this.words=[];this.partial=[]}
  apply(events){
    for(const e of events){
      const valid=words=>{if(!Array.isArray(words))throw Error('Malformed speech recognition words');return words.map(w=>{
        if(typeof w?.text!=='string'||w.text.length>2000||!Number.isFinite(w.start)||w.start<0||w.start>3660||!Number.isFinite(w.end)||w.end<w.start||w.end>3660)throw Error('Invalid speech recognition timestamp');
        return {text:w.text,start:w.start,end:w.end,join:w.join===true};
      })};
      if(e.type==='commit'){this.words.push(...valid(e.words));this.partial=[]}
      else if(e.type==='replace'){this.words=valid(e.words);this.partial=[]}
      else if(e.type==='partial'){this.partial=valid([...(e.open||[]),...(e.tail||[])])}
      if(this.words.length+this.partial.length>150000)throw Error('Transcript word limit exceeded');
    }
  }
  text(){return joinWords([...this.words,...this.partial])}
}
export function joinWords(words){return words.map((w,i)=>(i&&!w.join?' ':'')+w.text).join('')}
export function timedSegments(tracks){
  const result=[];
  for(const [source,words] of Object.entries(tracks)){
    if(!['system','microphone'].includes(source))throw Error('Invalid audio source');
    let group=[];
    const flush=()=>{if(group.length){result.push({source,start:group[0].start,end:Math.max(...group.map(w=>w.end)),text:joinWords(group)});group=[]}};
    for(const w of words){
      if(group.length&&(w.start-group.at(-1).end>1.2||w.start-group[0].start>15||group.length>=40))flush();
      group.push(w);if(/[.!?。！？]$/.test(w.text)&&group.length>=3)flush();
    }
    flush();
  }
  return result.sort((a,b)=>a.start-b.start||a.source.localeCompare(b.source));
}
function stamp(sec){const ms=Math.round(sec*1000);return new Date(ms).toISOString().slice(11,23)}
export function toVTT(segments){
  return 'WEBVTT\n\n'+segments.map(s=>stamp(s.start)+' --> '+stamp(Math.max(s.start+.001,s.end))+'\n'+(s.source==='system'?'System audio':'Microphone')+': '+s.text.replace(/[\r\n]+/g,' ')+'\n').join('\n');
}
export class ASRClient{
  constructor({WorkerClass=globalThis.Worker,onUpdate=()=>{},onFailure=()=>{}}={}){
    this.worker=new WorkerClass('/asr-worker.js',{type:'module'});this.id=0;this.pending=new Map();this.stream=new WordStream();this.onUpdate=onUpdate;this.onFailure=onFailure;this.failed=false;
    this.worker.onmessage=({data})=>{const p=this.pending.get(data.id);if(!p)return;this.pending.delete(data.id);clearTimeout(p.timer);if(data.error)p.reject(Error(data.error));else p.resolve(data.events||[])};
    this.worker.onerror=()=>this.fail(Error('TinyASR worker failed.'));
  }
  request(type,extra={},transfer=[]){
    if(this.failed)return Promise.reject(Error('TinyASR worker unavailable.'));
    return new Promise((resolve,reject)=>{
      const id=++this.id,timer=setTimeout(()=>this.fail(Error('TinyASR worker timed out.')),120000);this.pending.set(id,{resolve,reject,timer});
      try{this.worker.postMessage({id,type,...extra},transfer)}catch(e){this.fail(e)}
    });
  }
  async init(language,live=true){await this.request('init',{language});if(live)await this.request('start')}
  push(samples){
    if(this.failed)return;
    if(this.pending.size>=100){this.fail(Error('Live transcription fell behind. Use second pass or WAV export.'));return}
    const copy=samples.slice();
    this.request('audio',{samples:copy},[copy.buffer]).then(events=>{if(!this.failed){this.stream.apply(events);this.onUpdate(this.stream.text())}}).catch(e=>this.fail(e));
  }
  async stop(){const events=await this.request('stop');this.stream.apply(events);this.onUpdate(this.stream.text());return this.stream.words}
  async secondPass(chunks){
    const stream=new WordStream();await this.request('file-start');
    for(let i=0;i<chunks.length;i+=25){
      const group=chunks.slice(i,i+25),samples=new Float32Array(group.reduce((sum,c)=>sum+c.length,0));let offset=0;
      for(const chunk of group){for(const v of chunk)samples[offset++]=v<0?v/32768:v/32767}
      stream.apply(await this.request('file-audio',{samples},[samples.buffer]));
    }
    stream.apply(await this.request('file-stop'));return stream.words;
  }
  fail(error){if(this.failed)return;this.close();this.onFailure(error)}
  close(){this.failed=true;this.worker.terminate();for(const p of this.pending.values()){clearTimeout(p.timer);p.reject(Error('TinyASR worker closed.'))}this.pending.clear()}
}
