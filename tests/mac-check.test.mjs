import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wavPCM} from '../scripts/mac-check.mjs';
import {wavBlob} from '../public/capture.js';
test('acceptance diagnostic only accepts valid mono 16 kHz PCM synthetic WAV',async()=>{
  const pcm=Int16Array.of(-300,0,300);const buf=Buffer.from(await wavBlob([pcm]).arrayBuffer());
  assert.deepEqual([...wavPCM(buf)],[212,254,0,0,44,1]);
  const invalid=Buffer.from(buf);invalid.writeUInt32LE(44100,24);assert.throws(()=>wavPCM(invalid),/16kHz/);
  assert.throws(()=>wavPCM(buf.subarray(0,46)),/Truncated/);
  assert.throws(()=>wavPCM(Buffer.from('foo')),/Invalid WAV/);
});
