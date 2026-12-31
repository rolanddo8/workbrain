import {test} from 'node:test';
import assert from 'node:assert/strict';
import {importMetadata,transcriptLines,provenanceForSpan,updateActionTracking} from '../meeting.mjs';
import {processTranscript} from '../engine.mjs';
import {enrichMeeting} from '../review.mjs';

test('consent metadata is explicit and source filenames are bounded and local',()=>{
  assert.throws(()=>importMetadata({}));
  assert.throws(()=>importMetadata({consent:'true'}));
  assert.throws(()=>importMetadata({consent:true,sourceFormat:'mp3'}));
  assert.throws(()=>importMetadata({consent:true,sourceName:'../secret.txt'}));
  assert.deepEqual(importMetadata({consent:true,sourceFormat:'vtt',sourceName:'test.vtt'},'now'),{sourceFormat:'vtt',sourceName:'test.vtt',consent:{state:'confirmed',at:'now',scope:'local-transcript-processing'}});
});
test('VTT and SRT import preserves cue evidence offsets and explicit speaker/time',()=>{
  const vtt='WEBVTT\r\n\r\nNOTE private metadata\r\nQZZ should not be extracted.\r\n\r\n1\r\n00:01:02.000 --> 00:01:04.500\r\n<v Alex>We agreed to document the fictional service.</v>\r\n\r\n';
  const lines=transcriptLines(vtt,'vtt');
  assert.equal(lines.length,1);
  assert.equal(lines[0].speaker,'Alex');
  assert.equal(lines[0].startMs,62000);
  assert.equal(lines[0].endMs,64500);
  const result=processTranscript({transcript:vtt,sourceFormat:'vtt'},[]);
  assert.equal(result.decisions.length,1);
  assert.equal(result.decisions[0].evidence.speaker,'Alex');
  assert.equal(vtt.slice(result.decisions[0].evidence.start,result.decisions[0].evidence.end),result.decisions[0].sourceQuote);
  assert.ok(!result.unknowns.includes('QZZ'));
  const srt='1\n00:00:01,000 --> 00:00:03,500\nSam: I will write a synthetic test.\n';
  const a=processTranscript({transcript:srt,sourceFormat:'srt'},[]).actions[0];
  assert.equal(a.evidence.speaker,'Sam');assert.equal(a.evidence.startMs,1000);assert.equal(a.evidence.endMs,3500);
});
test('plain transcript provenance uses explicit speaker and timestamp and never invents missing data',()=>{
  const raw='[00:02:10] Morgan: I will test the demo.\nAn unattributed statement.\n';
  const lines=transcriptLines(raw);
  assert.equal(lines[0].speaker,'Morgan');assert.equal(lines[0].startMs,130000);
  assert.equal(lines[1].speaker,null);assert.equal(lines[1].startMs,null);
  const p=provenanceForSpan(lines,lines[0].start,lines[0].end);
  assert.equal(p.speaker,'Morgan');assert.equal(p.startMs,130000);assert.equal(p.endMs,null);
});
test('tracking is independent of extracted and reviewed status; unchanged action survives reprocessing',()=>{
  const raw={id:'m',title:'Synthetic',date:'2026-01-01',transcript:'Alex: I will test the demo.'};
  const m=enrichMeeting({...raw,...processTranscript(raw,[])});
  const a=m.actions[0];
  assert.equal(a.tracking.state,'untracked');
  const updated=updateActionTracking(m,a.id,{version:0,state:'in_progress',assignee:'Alex',dueDate:'2026-02-01'});
  assert.equal(updated.actions[0].status,a.status);
  assert.equal(updated.actions[0].review.state,'unreviewed');
  const processed=enrichMeeting({...updated,...processTranscript(raw,[])},updated);
  assert.equal(processed.actions[0].tracking.state,'in_progress');
  assert.equal(processed.actions[0].tracking.history.length,1);
  assert.throws(()=>updateActionTracking(updated,a.id,{version:0,state:'done'}),e=>e.status===409);
});
