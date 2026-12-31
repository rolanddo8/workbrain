import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WordStream,timedSegments,toVTT,ASRClient} from '../public/asr.js';
import {transcriptLines} from '../meeting.mjs';
const word=(text,start,end,join=false)=>({text,start,end,join});
test('TinyASR commit/partial/replace events preserve final words and validate timestamps',()=>{
  const s=new WordStream();s.apply([{type:'commit',words:[word('Hello',0,1)]},{type:'partial',open:[word('world',1,2)],tail:[]}]);assert.equal(s.text(),'Hello world');assert.equal(s.words.length,1);
  s.apply([{type:'replace',words:[word('Corrected',0,1),word('.',1,1,true)]}]);assert.equal(s.text(),'Corrected.');assert.throws(()=>s.apply([{type:'commit',words:[word('bad',2,1)]}]),/timestamp/);
});
test('source-labelled VTT orders independent tracks without inventing identities',()=>{
  const vtt=toVTT(timedSegments({system:[word('Remote',2,3)],microphone:[word('Local',1,1.5)]}));
  const lines=transcriptLines(vtt,'vtt');assert.deepEqual(lines.map(l=>[l.speaker,l.startMs,l.text]),[['Microphone',1000,'Local'],['System audio',2000,'Remote']]);
});
test('worker protocol supports live and file passes with injected worker',async()=>{
  class Worker{postMessage(m){queueMicrotask(()=>this.onmessage({data:{id:m.id,events:m.type==='stop'||m.type==='file-stop'?[{type:'commit',words:[word('Demo',0,1)]}]:[]}}))}terminate(){this.closed=true}}
  const c=new ASRClient({WorkerClass:Worker});await c.init('en');c.push(Float32Array.of(.1));assert.equal((await c.stop())[0].text,'Demo');assert.equal((await c.secondPass([Int16Array.of(1)]))[0].text,'Demo');c.close();assert.equal(c.worker.closed,true);await assert.rejects(c.request('start'),/unavailable/);
});
