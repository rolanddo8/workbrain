import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HybridRetriever, validateVectors, createOllamaEmbedder } from '../semantic.mjs';
import { processTranscript, searchContext } from '../engine.mjs';
import { enrichMeeting } from '../review.mjs';

const entity={id:'qstack',name:'Example Queue',aliases:['EQX'],type:'system',description:'Fictional queue'};
function meeting(id,transcript,date='2026-01-01') {
  const base={id,title:'Synthetic meeting '+id,transcript,date};
  return enrichMeeting({...base,...processTranscript(base,[entity])});
}
const related=meeting('a','Example Queue stores requests during temporary failures.');
const irrelevant=meeting('b','The cafeteria serves sandwiches.');
const options={meetings:[related,irrelevant],entities:[entity],query:'How does it recover when unavailable?'};
// A deterministic test double exercises orchestration, not model quality.
const fakeEmbedding=text=>/recover|unavailable|temporary failures/.test(text)?[1,0,0]:/queue/i.test(text)?[0,.9,.1]:[0,0,1];

test('semantic search retrieves a paraphrase with no lexical match and caches document embeddings',async()=>{
  let calls=[];
  const h=new HybridRetriever({model:'fixture',embed:async inputs=>{calls.push(inputs);return inputs.map(fakeEmbedding)}});
  assert.equal(searchContext(options).length,0);
  const result=await h.search(options);
  assert.equal(result.retrieval.mode,'hybrid');
  assert.ok(result.sources.some(s=>s.meetingId==='a'&&s.semanticSimilarity===1));
  assert.ok(!result.sources.some(s=>s.meetingId==='b'));
  const before=calls.length;
  await h.search(options);
  assert.equal(calls.length,before+1,'Only query is re-embedded');
  h.clear();
  assert.equal(h.cache.size,0);
  await h.search(options);
  assert.ok(calls.length>before+2);
});

test('hybrid search honors review filters, effective dates, and exact alias matches',async()=>{
  const active=structuredClone(related);
  active.knowledge[0].review={state:'verified',effectiveFrom:'2026-01-01',effectiveTo:'2026-02-01'};
  const rejected=meeting('c','Example Queue stores requests during temporary failures.');
  rejected.knowledge[0].review={state:'rejected'};
  const h=new HybridRetriever({model:'fixture',embed:async inputs=>inputs.map(fakeEmbedding)});
  const first=await h.search({...options,meetings:[active,rejected],verifiedOnly:true,asOf:'2026-01-20'});
  assert.deepEqual(first.sources.map(s=>s.meetingId),['a']);
  assert.equal(first.sources[0].reviewState,'verified');
  const later=await h.search({...options,meetings:[active,rejected],verifiedOnly:true,asOf:'2026-03-01'});
  assert.equal(later.sources.length,0);
  const alias=await h.search({...options,query:'EQX'});
  assert.ok(alias.sources.some(s=>s.kind==='entity'&&s.lexicalScore>0));
});

test('hybrid fallback is exact lexical result when embeddings fail or are invalid; explicit lexical skip does not call local model',async()=>{
  const input={...options,query:'Example Queue'};
  for(const embed of [async()=>{throw Error('offline')},async inputs=>inputs.map(()=>[NaN,0]),async inputs=>inputs.map(()=>[0,0])]){
    const h=new HybridRetriever({model:'fixture',embed});
    const result=await h.search(input);
    assert.equal(result.retrieval.reason,'embedding-unavailable');
    assert.deepEqual(result.sources,searchContext(input).slice(0,8));
  }
  let invoked=false;const h=new HybridRetriever({model:'fixture',embed:async()=>{invoked=true;return []}});
  assert.equal((await h.search(input,{lexicalOnly:true})).retrieval.reason,'requested');
  assert.equal(invoked,false);
});

test('bounded hybrid index indicates limited coverage and raw excerpts preserve their source offsets',async()=>{
  const h=new HybridRetriever({model:'fixture',embed:async inputs=>inputs.map(fakeEmbedding),maxCandidates:1});
  const result=await h.search({...options,query:'Example Queue'});
  assert.equal(result.retrieval.partial,true);
  assert.equal(result.retrieval.indexed,1);
  const text='Line with whitespace  and a marker.\n'+('ab '.repeat(700))+' unique-marker';
  const m=meeting('long',text);
  const results=searchContext({query:'unique marker',meetings:[m],entities:[]});
  const raw=results.find(s=>s.kind==='transcript');
  assert.ok(raw);
  assert.equal(text.slice(raw.evidence.start,raw.evidence.end),raw.sourceQuote);
});

test('Ollama embedding adapter targets loopback, disallows redirects and validates response shape',async t=>{
  let request;
  t.mock.method(globalThis,'fetch',async(url,options)=>{request={url,options};return {ok:true,json:async()=>({embeddings:[[1,2],[3,4]]})}});
  const model=createOllamaEmbedder('fixture');
  assert.deepEqual(await model(['first','second']),[[1,2],[3,4]]);
  assert.equal(request.url,'http://127.0.0.1:11434/api/embed');
  assert.equal(request.options.redirect,'error');
  assert.deepEqual(JSON.parse(request.options.body).input,['first','second']);
  assert.throws(()=>createOllamaEmbedder('example-cloud'));
  assert.throws(()=>validateVectors([[1,2],[1]],2));
});
