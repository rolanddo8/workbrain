import { createHash } from 'node:crypto';
import { rankCandidates, selectRanked, semanticQuery, searchContext } from './engine.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const norm = v => Math.sqrt(v.reduce((a,b)=>a+b*b,0));
export function validateVectors(vectors,count) {
  if(!Array.isArray(vectors)||vectors.length!==count||!vectors.length)throw Error('Unexpected embedding count');
  const size=vectors[0]?.length;
  if(!Number.isInteger(size)||size<2||size>8192)throw Error('Invalid embedding dimensions');
  for(const v of vectors)if(!Array.isArray(v)||v.length!==size||!v.every(Number.isFinite)||!Number.isFinite(norm(v))||norm(v)===0)throw Error('Invalid embedding vector');
  return vectors;
}
export function cosine(a,b) {
  if(a.length!==b.length)return -1;
  return a.reduce((v,x,i)=>v+x*b[i],0)/(norm(a)*norm(b));
}
export function createOllamaEmbedder(model) {
  if(typeof model!=='string'||!model.trim()||/cloud|https?:\/\//i.test(model))throw Error('Only locally installed embedding models are supported');
  return async(input,{signal}={})=>{
    const response=await fetch('http://127.0.0.1:11434/api/embed',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,input,truncate:true,keep_alive:'5m'}),signal});
    if(!response.ok)throw Error('Local embedding model unavailable');
    const result=await response.json();
    return validateVectors(result.embeddings,input.length);
  };
}
export class HybridRetriever {
  constructor({embed=null,model=null,maxCandidates=192,cacheSize=512,threshold=.65,timeoutMs=15000}={}) {
    this.embed=embed;this.model=model;this.maxCandidates=maxCandidates;this.cacheSize=cacheSize;this.threshold=threshold;this.timeoutMs=timeoutMs;this.cache=new Map();this.generation=0;
  }
  clear(){this.cache.clear();this.generation++;}
  async search(options,{lexicalOnly=false}={}) {
    const baseline=searchContext(options).slice(0,8);
    if(!this.embed||lexicalOnly)return {sources:baseline,retrieval:{mode:'lexical',reason:lexicalOnly?'requested':this.model?'embedding-unavailable':'not-configured'}};
    const generation=this.generation;
    try {
      const candidates=rankCandidates({...options,includeUnmatched:true});
      const selected=candidates.slice(0,this.maxCandidates);
      if(!selected.length)return {sources:[],retrieval:{mode:'hybrid',model:this.model,indexed:0,eligible:0}};
      const signal=AbortSignal.timeout(this.timeoutMs);
      const query=semanticQuery(options.query,options.entities);
      const [q]=validateVectors(await this.embed([query],{signal}),1);
      const vectors=new Map(),pending=[];
      for(const r of selected){
        const input=(r.title+'\n'+r.candidateText).slice(0,4000);
        const key=hash(this.model+'\0'+input);
        const cached=this.cache.get(key);
        if(cached&&cached.length===q.length){vectors.set(r.candidateIndex,cached);this.cache.delete(key);this.cache.set(key,cached);}
        else pending.push({r,input,key});
      }
      for(let i=0;i<pending.length;i+=24){
        const batch=pending.slice(i,i+24);
        const result=validateVectors(await this.embed(batch.map(x=>x.input),{signal}),batch.length);
        for(let j=0;j<batch.length;j++){
          const {r,key}=batch[j],v=result[j];
          if(v.length!==q.length)throw Error('Embedding dimensions changed');
          vectors.set(r.candidateIndex,v);
          if(this.generation===generation){this.cache.set(key,v);while(this.cache.size>this.cacheSize)this.cache.delete(this.cache.keys().next().value);}
        }
      }
      const ranks=selected.map(r=>{
        const similarity=cosine(q,vectors.get(r.candidateIndex));
        const semantic=similarity>=this.threshold?similarity:0;
        const lexicalScore=r.score;
        // Preserve strong exact aliases and reward semantic corroboration; no inferred claims.
        const score=lexicalScore+semantic*8;
        return {...r,score:Math.round(score*100)/100,lexicalScore,semanticSimilarity:Math.round(similarity*1000)/1000,titleOnly:r.titleOnly&&!semantic};
      }).filter(r=>r.score>0).sort((a,b)=>b.score-a.score||b.lexicalScore-a.lexicalScore||a.candidateIndex-b.candidateIndex);
      return {sources:selectRanked(ranks,8),retrieval:{mode:'hybrid',model:this.model,indexed:selected.length,eligible:candidates.length,partial:selected.length<candidates.length,threshold:this.threshold}};
    } catch {
      return {sources:baseline,retrieval:{mode:'lexical',reason:'embedding-unavailable'}};
    }
  }
}
