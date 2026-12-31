import {test} from 'node:test';
import assert from 'node:assert/strict';
import {suggestCorrections,addCorrection,reviewCorrection} from '../corrections.mjs';
import {searchContext,seedEntities} from '../engine.mjs';
const transcript='WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nSystem audio: The boss service handles requests.\n\n00:00:05.000 --> 00:00:07.000\nMicrophone: I will review retry behavior.\n';
const meeting={id:'recording-test',date:'2026-01-01',title:'Synthetic meeting',revision:1,sourceFormat:'vtt',transcript,recording:{provider:'tinyasr'}};
test('glossary correction is exact source annotation, retained on reprocess, separate from verified claims',()=>{
  const suggestions=suggestCorrections(meeting,seedEntities);
  assert.equal(suggestions.length,1);const c=suggestions[0];assert.equal(c.quote,'boss');assert.equal(transcript.slice(c.start,c.end),'boss');assert.equal(c.evidence.speaker,'System audio');
  const m={...meeting,corrections:suggestions};const reviewed=reviewCorrection(m,c.id,{version:0,state:'accepted'});
  assert.equal(reviewed.transcript,transcript);assert.equal(reviewed.corrections[0].state,'accepted');assert.equal(suggestCorrections(reviewed,seedEntities)[0].version,1);
  assert.throws(()=>reviewCorrection(reviewed,c.id,{version:0,state:'rejected'}),/changed/);
  const sources=searchContext({query:'BOS',meetings:[reviewed],entities:seedEntities});assert.ok(sources.some(s=>s.kind==='term-annotation'&&s.sourceQuote==='boss'));
  assert.ok(!searchContext({query:'BOS',verifiedOnly:true,meetings:[reviewed],entities:seedEntities}).some(s=>s.kind==='term-annotation'));
});
test('manual correction requires unique source text, valid glossary and revision',()=>{
  assert.throws(()=>addCorrection(meeting,{revision:0,quote:'retry behavior',entityId:'bos'},seedEntities),/changed/);
  assert.throws(()=>addCorrection(meeting,{revision:1,quote:'00:00:01.000',entityId:'bos'},seedEntities),/uniquely/);
  assert.throws(()=>addCorrection(meeting,{revision:1,quote:'System audio',entityId:'bos'},seedEntities),/uniquely/);
  const m=addCorrection(meeting,{revision:1,quote:'retry behavior',entityId:'bos'},seedEntities);
  assert.equal(m.corrections[0].origin,'manual');assert.equal(m.corrections[0].state,'pending');
  assert.equal(m.transcript,transcript);
});
