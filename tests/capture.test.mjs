import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectedSources,toPCM16,wavBlob,CaptureSession} from '../public/capture.js';
test('capture requires explicit consent and separate input devices',()=>{
  assert.throws(()=>selectedSources({system:'a'}),/permission/);
  assert.throws(()=>selectedSources({consent:true}),/at least/);
  assert.throws(()=>selectedSources({consent:true,system:'a',mic:'a'}),/separate/);
  assert.deepEqual(selectedSources({consent:true,system:'a',mic:'b'}),[{kind:'system',id:'a'},{kind:'microphone',id:'b'}]);
});
test('WAV encodes 16kHz PCM with exact little-endian samples',async()=>{
  const pcm=toPCM16(new Float32Array([-2,-.5,0,.5,2,NaN]));
  assert.deepEqual([...pcm],[-32768,-16384,0,16384,32767,0]);
  const bytes=await wavBlob([pcm]).arrayBuffer(),v=new DataView(bytes);
  assert.equal(new TextDecoder().decode(bytes.slice(0,4)),'RIFF');assert.equal(v.getUint32(24,true),16000);assert.equal(v.getUint32(40,true),12);assert.equal(v.getInt16(44,true),-32768);assert.equal(v.getInt16(52,true),32767);
});
test('capture uses independent input devices and releases streams on stop or failure',async()=>{
  const stopped=[],requested=[],nodes=[];
  const media={getUserMedia:async({audio})=>{const id=audio.deviceId.exact;requested.push(id);if(id==='fail')throw Error('denied');return {getTracks:()=>[{stop:()=>stopped.push(id),addEventListener(){}}]}}};
  class Audio{sampleRate=16000;state='running';audioWorklet={addModule:async()=>{}};resume=async()=>{};createMediaStreamSource(){return {connect(){},disconnect(){}}};close=async()=>{this.state='closed'}}
  class Node{constructor(){nodes.push(this);this.port={postMessage:m=>{if(m==='stop')this.port.onmessage({data:{type:'stopped'}})}}}connect(){}disconnect(){}}
  const c=new CaptureSession({media,Audio,Node});await c.open([{kind:'system',id:'a'},{kind:'microphone',id:'b'}]);
  nodes[0].port.onmessage({data:{type:'pcm',samples:Float32Array.of(.5,0)}});const tracks=await c.stop();
  assert.deepEqual(requested,['a','b']);assert.deepEqual(stopped,['a','b']);assert.equal(tracks[0].samples,2);assert.equal(tracks[1].samples,0);
  const f=new CaptureSession({media,Audio,Node});await assert.rejects(f.open([{kind:'system',id:'a'},{kind:'microphone',id:'fail'}]),/denied/);assert.equal(stopped.at(-1),'a');
});

test('AudioWorklet mixes to mono, emits PCM only when active, flushes on stop and does not monitor audio',async()=>{
  const {readFileSync}=await import('node:fs');const vm=await import('node:vm');
  let Constructor;const messages=[];
  class Processor{constructor(){this.port={postMessage:m=>messages.push(m)}}}
  vm.runInNewContext(readFileSync(new URL('../public/pcm-worklet.js',import.meta.url),'utf8'),{AudioWorkletProcessor:Processor,registerProcessor:(_,c)=>{Constructor=c},Float32Array});
  const p=new Constructor(),left=Float32Array.of(.4,.8),right=Float32Array.of(.2,-.4),output=Float32Array.of(1,1);
  p.process([[left,right]],[[output]]);assert.equal(messages.length,0);assert.deepEqual([...output],[0,0]);
  p.port.onmessage({data:'start'});p.process([[left,right]],[[output]]);p.port.onmessage({data:'stop'});
  assert.equal(messages[0].type,'pcm');assert.ok(Math.abs(messages[0].samples[0]-.3)<1e-6);assert.ok(Math.abs(messages[0].samples[1]-.2)<1e-6);assert.equal(messages[1].type,'stopped');
});
