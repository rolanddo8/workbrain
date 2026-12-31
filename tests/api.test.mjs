import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function startServer(dataDir, options={}) {
  const child = spawn(process.execPath, [...(options.mockChat?['--import','./tests/fixtures/mock-ollama.mjs']:[]),'server.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, OLLAMA_MODEL: '', OLLAMA_EMBED_MODEL: '', OLLAMA_STORE_SUMMARY: '1', WORKBRAIN_CONTEXT_TOKEN:'',WORKBRAIN_ALLOW_UNREVIEWED:'', ...options.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let base = null;
  child.stdout.on('data', data => {
    output += data.toString();
    const match = output.match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
    if (match) base = 'http://127.0.0.1:' + match[1];
  });
  child.stderr.on('data', data => { output += data.toString(); });
  async function stop() {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, 'exit');
    }
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && child.exitCode === null && !base) await delay(50);
  if (!base) {
    await stop();
    throw new Error('Server startup failed: ' + output);
  }
  async function request(path, method = 'GET', payload, headers = {}) {
    const result = await fetch(base + path, {
      method,
      headers: { ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });
    return { status: result.status, data: await result.json(), headers: result.headers };
  }
  return { child, request, stop, base };
}

test('local API imports and persists meetings, updates glossary, answers from evidence, exports and deletes', { timeout: 20000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workbrain-test-'));
  let server;
  try {
    server = await startServer(dir);
    const state = await server.request('/api/state');
    assert.equal(state.status, 200);
    assert.deepEqual(state.data.meetings, []);
    assert.ok(Array.isArray(state.data.entities));
    const mode = await server.request('/api/status');
    assert.equal(mode.status, 200);
    assert.equal(mode.data.mode, 'heuristic');
    assert.equal(mode.data.retrievalMode,'lexical');

    // Entity is added after meeting import, then the original is reprocessed.
    const raw = '  Alex: QZX handles fictional retry requests.\nMorgan: We agreed to document retry behavior.\nMorgan: I will write a test tomorrow.\n';
    const body = { consent:true,title: 'Synthetic retry policy discussion', date: '2026-12-30', transcript: raw };
    const meeting = await server.request('/api/meetings', 'POST', body);
    assert.equal(meeting.status, 201);
    assert.ok(meeting.data.id);
    assert.equal(meeting.data.transcript, raw, 'Original transcript must preserve leading/trailing whitespace');
    assert.ok(meeting.data.summary);
    assert.ok(meeting.data.unknowns.includes('QZX'));
    const meetingId = meeting.data.id;

    const entity = await server.request('/api/entities', 'POST', {
      name: 'Example Queue System', type: 'system', aliases: ['QZX'], description: 'Synthetic entity for QA',
    });
    assert.equal(entity.status, 201);
    assert.ok(entity.data.id);

    const reprocessed = await server.request('/api/meetings/' + meetingId + '/reprocess', 'POST');
    assert.equal(reprocessed.status, 200);
    assert.equal(reprocessed.data.id, meetingId);
    assert.equal(reprocessed.data.transcript, raw);
    assert.ok(reprocessed.data.mentions.includes(entity.data.id));
    assert.ok(!reprocessed.data.unknowns.includes('QZX'));

    const answer = await server.request('/api/ask', 'POST', { query: 'QZX retry behavior' });
    assert.equal(answer.status, 200);
    assert.equal(answer.data.mode, 'retrieval');
    assert.equal(answer.data.retrieval.mode,'lexical');
    assert.ok(answer.data.answer);
    assert.ok(answer.data.sources.some(s => s.meetingId === meetingId && /retry/i.test(s.text)));

    const exported = await server.request('/api/export');
    assert.equal(exported.status, 200);
    assert.ok(exported.headers.get('Content-Disposition')?.includes('attachment'));
    assert.ok(exported.data.meetings.some(m => m.id === meetingId));
    assert.ok(exported.data.entities.some(e => e.id === entity.data.id));

    await server.stop();
    server = await startServer(dir);
    const restarted = await server.request('/api/state');
    assert.ok(restarted.data.meetings.some(m => m.id === meetingId && m.transcript === raw));
    assert.ok(restarted.data.entities.some(e => e.id === entity.data.id));

    const edited = await server.request('/api/entities/' + entity.data.id, 'PUT', {
      name: 'Example Queue System', type: 'system', aliases: ['QZX', 'Example Queue'], description: 'Updated fictional entity',
    });
    assert.equal(edited.status, 200);
    assert.ok(edited.data.aliases.includes('Example Queue'));
    assert.equal((await server.request('/api/meetings/' + meetingId, 'DELETE')).status, 200);
    assert.equal((await server.request('/api/entities/' + entity.data.id, 'DELETE')).status, 200);
    const after = await server.request('/api/state');
    assert.ok(!after.data.meetings.some(m => m.id === meetingId));
    assert.ok(!after.data.entities.some(e => e.id === entity.data.id));
  } finally {
    if (server) await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('local API validates input and blocks cross-origin mutation', { timeout: 10000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workbrain-test-'));
  let server;
  try {
    server = await startServer(dir);
    const invalid = await server.request('/api/meetings', 'POST', { title: '', date: 'bad', transcript: 'test' });
    assert.equal(invalid.status, 400);
    const invalidDate = await server.request('/api/meetings', 'POST', { consent:true,title: 'Test', date: '2026-02-31', transcript: 'test' });
    assert.equal(invalidDate.status, 400);
    const forbidden = await server.request('/api/entities', 'POST', { name: 'Unwanted', type: 'system' }, { Origin: 'https://untrusted.example' });
    assert.equal(forbidden.status, 403);
    const empty = await server.request('/api/ask', 'POST', { query: '' });
    assert.equal(empty.status, 400);
    const state = await server.request('/api/state');
    assert.equal(state.data.meetings.length, 0);
    assert.ok(!state.data.entities.some(e => e.name === 'Unwanted'));
  } finally {
    if (server) await server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('review history survives reprocessing and restart; verified-only search respects effective dates and supersession', {timeout:20000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-review-'));
  let server;
  try{
    server=await startServer(dir);
    const first=await server.request('/api/meetings','POST',{consent:true,title:'Fictional policy',date:'2026-01-01',transcript:'  Alex: Example Service uses   retry policy alpha.\r\n'});
    const second=await server.request('/api/meetings','POST',{consent:true,title:'Fictional policy update',date:'2026-02-01',transcript:'Sam: Example Service uses retry policy beta.'});
    assert.equal(first.status,201);assert.equal(second.status,201);
    const a=first.data.knowledge[0],b=second.data.knowledge[0];
    assert.equal(first.data.transcript.slice(a.evidence.start,a.evidence.end),a.sourceQuote);
    assert.equal(a.review.state,'unreviewed');
    const path=(m,c)=>'/api/meetings/'+m.id+'/claims/knowledge/'+c.id;
    const mark=(m,c,extra={})=>server.request(path(m,c),'PUT',{state:'verified',version:0,...extra});
    assert.equal((await mark(first.data,a,{effectiveFrom:'2026-01-01',note:'Checked source'})).status,200);
    assert.equal((await mark(first.data,a)).status,409);
    assert.equal((await mark(second.data,b,{effectiveFrom:'2026-02-01',related:[{type:'supersedes',claimId:a.id}]})).status,200);
    const query=asOf=>server.request('/api/ask','POST',{query:'retry policy',verifiedOnly:true,asOf});
    const jan=await query('2026-01-15'),mar=await query('2026-03-01');
    assert.deepEqual(jan.data.sources.map(x=>x.claimId),[a.id]);
    assert.deepEqual(mar.data.sources.map(x=>x.claimId),[b.id]);
    const updated=await server.request('/api/meetings/'+first.data.id+'/reprocess','POST',{});
    assert.equal(updated.data.knowledge[0].id,a.id);
    assert.equal(updated.data.knowledge[0].review.history.length,1);
    assert.equal(updated.data.transcript,first.data.transcript);
    await server.stop();server=await startServer(dir);
    assert.deepEqual((await query('2026-03-01')).data.sources.map(x=>x.claimId),[b.id]);
    const reject=await server.request(path(second.data,b),'PUT',{state:'rejected',version:1,note:'Rejected after review'});
    assert.equal(reject.status,200);
    assert.equal(reject.data.knowledge[0].review.history.length,2);
    assert.deepEqual((await query('2026-03-01')).data.sources.map(x=>x.claimId),[a.id]);
    assert.equal((await query('bad')).status,400);
  }finally{if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});

test('local model pipeline stores exact summary evidence, falls back on invalid citations, and supports retention controls', {timeout:20000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-model-'));
  let server;
  try{
    server=await startServer(dir,{mockChat:true,env:{OLLAMA_MODEL:'fixture'}});
    const input={consent:true,title:'Queue fixture',date:'2026-01-01',transcript:'Alex: Example Queue stores requests during temporary failures.'};
    const m=await server.request('/api/meetings','POST',input);
    assert.equal(m.status,201);assert.equal(m.data.processingMode,'local-model+heuristics');
    const point=m.data.generatedSummary.points[0];
    assert.equal(input.transcript.slice(point.start,point.end),point.quote);
    assert.notEqual(m.data.summary,point.text,'Generated summary must not replace deterministic index');
    const bad=await server.request('/api/meetings','POST',{...input,title:'Invalid summary'});
    assert.equal(bad.data.processingMode,'heuristic');assert.equal(bad.data.generatedSummary,null);
    const answer=await server.request('/api/ask','POST',{query:'Queue'});
    assert.equal(answer.data.mode,'local-model');assert.ok(answer.data.sections.length);
    const citation=answer.data.sections[0].citations[0];
    assert.ok(answer.data.sources[citation.source-1].sourceQuote.includes(citation.quote));
    const invalid=await server.request('/api/ask','POST',{query:'Queue invalid'});
    assert.equal(invalid.data.mode,'retrieval');
    assert.equal(invalid.data.generation.reason,'model-unavailable-or-invalid');
    const skipped=await server.request('/api/ask','POST',{query:'Queue',generate:false});
    assert.equal(skipped.data.generation.reason,'requested');
    await server.stop();server=await startServer(dir,{mockChat:true,env:{OLLAMA_MODEL:'fixture',OLLAMA_STORE_SUMMARY:'0'}});
    const updated=await server.request('/api/meetings/'+m.data.id+'/reprocess','POST',{});
    assert.equal(updated.data.generatedSummary,null);
    assert.equal(updated.data.transcript,input.transcript);
    assert.equal(updated.data.summaryGeneration.reason,'disabled');
  }finally{if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});

test('developer context API and real MCP stdio subprocess enforce token and review scope, return references, and audit metadata only',{timeout:20000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-context-'));
  const token='synthetic_test_token_1234567890abcdefghijk';
  const headers={Authorization:'Bearer '+token};
  let server,client;
  try{
    server=await startServer(dir);
    assert.equal((await server.request('/api/context/search','POST',{query:'demo'},headers)).status,404);
    await server.stop();
    server=await startServer(dir,{env:{WORKBRAIN_CONTEXT_TOKEN:token}});
    assert.equal((await server.request('/api/context/search','POST',{query:'demo'})).status,401);
    const m=await server.request('/api/meetings','POST',{consent:true,title:'Synthetic developer demo',date:'2026-01-01',transcript:'Example Service stores demo records.'});
    const c=m.data.knowledge[0];
    const reviewed=await server.request('/api/meetings/'+m.data.id+'/claims/knowledge/'+c.id,'PUT',{state:'verified',version:0});
    const references=await server.request('/api/meetings/'+m.data.id+'/references','PUT',{revision:reviewed.data.revision,references:[{provider:'github',kind:'pull',key:'example/project#123'},{provider:'jira',kind:'issue',key:'DEMO-1'}]});
    assert.equal(references.status,200);
    assert.equal((await server.request('/api/meetings/'+m.data.id+'/references','PUT',{revision:reviewed.data.revision,references:[]})).status,409);
    assert.equal((await server.request('/api/context/search','POST',{query:'demo',verifiedOnly:false},headers)).status,403);
    const found=await server.request('/api/context/search','POST',{query:'demo'},headers);
    assert.equal(found.status,200);
    assert.equal(found.data.sources[0].claimId,c.id);
    assert.equal(found.data.sources[0].references.length,2);
    assert.equal(found.data.sources[0].reviewState,'verified');
    assert.equal((await server.request('/api/context/search','POST',{query:'demo'}, {...headers,Origin:'https://untrusted.example'})).status,403);
    client=spawn(process.execPath,['mcp.mjs'],{cwd:root,env:{...process.env,WORKBRAIN_CONTEXT_TOKEN:token,WORKBRAIN_CONTEXT_PORT:new URL(server.base).port,WORKBRAIN_ALLOW_UNREVIEWED:''},stdio:['pipe','pipe','pipe']});
    const lines=createInterface({input:client.stdout})[Symbol.asyncIterator]();
    async function rpc(method,params,id=1){client.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id})+'\n');const line=await lines.next();assert.equal(line.done,false);return JSON.parse(line.value);}
    assert.equal((await rpc('initialize',{protocolVersion:'2025-11-25'})).result.protocolVersion,'2025-11-25');
    client.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
    assert.equal((await rpc('tools/list',{})).result.tools[0].name,'search_work_context');
    const answer=await rpc('tools/call',{name:'search_work_context',arguments:{query:'demo'}});
    assert.equal(answer.result.isError,false);
    assert.equal(answer.result.structuredContent.sources[0].claimId,c.id);
    const audit=await server.request('/api/context/audit','GET',undefined,headers);
    assert.equal(audit.status,200);
    assert.ok(audit.data.entries.some(e=>e.outcome==='denied'));
    assert.ok(audit.data.entries.some(e=>e.outcome==='rejected'));
    assert.ok(audit.data.entries.some(e=>e.outcome==='success'&&e.sourceCount===1));
    assert.ok(!JSON.stringify(audit.data).includes(token));assert.ok(!JSON.stringify(audit.data).includes('demo'));
    client.stdin.end();await once(client,'exit');client=null;
  }finally{if(client)client.kill();if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});

test('consent-based caption import, tracking, and legacy consent gate survive local restart',{timeout:20000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-meeting-'));
  let server;
  try{
    server=await startServer(dir);
    const input={title:'Caption demo',date:'2026-01-01',sourceFormat:'vtt',sourceName:'demo.vtt',transcript:'WEBVTT\r\n\r\n00:00:10.000 --> 00:00:12.000\r\n<v Alex>I will test the queue.</v>\r\n'};
    assert.equal((await server.request('/api/meetings','POST',input)).status,400);
    assert.equal((await server.request('/api/meetings','POST',{...input,consent:true,transcript:'not a cue'})).status,400);
    const imported=await server.request('/api/meetings','POST',{...input,consent:true});
    assert.equal(imported.status,201);assert.equal(imported.data.transcript,input.transcript);assert.equal(imported.data.consent.state,'confirmed');
    const a=imported.data.actions[0];assert.equal(a.evidence.speaker,'Alex');assert.equal(a.evidence.startMs,10000);
    const url='/api/meetings/'+imported.data.id+'/actions/'+a.id+'/tracking';
    const tracked=await server.request(url,'PUT',{version:0,state:'open',assignee:'Alex',dueDate:'2026-02-01'});
    assert.equal(tracked.status,200);assert.equal(tracked.data.actions[0].tracking.assignee,'Alex');
    assert.equal((await server.request(url,'PUT',{version:0,state:'done'})).status,409);
    const reprocessed=await server.request('/api/meetings/'+imported.data.id+'/reprocess','POST',{});
    assert.equal(reprocessed.data.actions[0].tracking.state,'open');assert.equal(reprocessed.data.actions[0].tracking.history.length,1);
    assert.equal(reprocessed.data.transcript,input.transcript);
    await server.stop();
    // Simulate an older stored import without recorded authorization.
    const db=new DatabaseSync(join(dir,'workbrain.sqlite'));
    const legacy={...reprocessed.data};delete legacy.consent;
    db.prepare('UPDATE meetings SET payload=? WHERE id=?').run(JSON.stringify(legacy),legacy.id);db.close();
    server=await startServer(dir);
    const state=await server.request('/api/state');
    assert.equal(state.data.meetings[0].consent.state,'legacy-unconfirmed');
    assert.equal((await server.request('/api/ask','POST',{query:'queue'})).data.sources.filter(x=>x.meetingId===legacy.id).length,0);
    assert.equal((await server.request('/api/meetings/'+legacy.id+'/reprocess','POST',{})).status,403);
    assert.equal((await server.request('/api/meetings/'+legacy.id+'/consent','POST',{consent:true})).status,200);
    assert.ok((await server.request('/api/ask','POST',{query:'queue'})).data.sources.some(x=>x.meetingId===legacy.id));
    const persisted=await server.request('/api/state');
    assert.equal(persisted.data.meetings[0].actions[0].tracking.dueDate,'2026-02-01');
  }finally{if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});

test('recorder routes and local TinyASR asset allowlist are served without enabling remote access',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-asr-'));let server;
  try{
    server=await startServer(dir);
    const page=await fetch(server.base+'/recorder');assert.equal(page.status,200);assert.match(await page.text(),/id="consent"/);assert.match(page.headers.get('content-security-policy'),/wasm-unsafe-eval/);
    const app=await fetch(server.base+'/');assert.doesNotMatch(app.headers.get('content-security-policy'),/wasm-unsafe-eval/);
    const missing=await server.request('/asr-assets/tinyasr.wasm');assert.equal(missing.status,404);
    const modelDir=join(dir,'models','tinyasr');await mkdir(modelDir,{recursive:true});await writeFile(join(modelDir,'tinyasr.wasm'),Buffer.from([0,97,115,109]));await writeFile(join(modelDir,'private.txt'),'private fixture');
    const asset=await fetch(server.base+'/asr-assets/tinyasr.wasm');assert.equal(asset.status,200);assert.equal(asset.headers.get('content-type'),'application/wasm');assert.deepEqual([...new Uint8Array(await asset.arrayBuffer())],[0,97,115,109]);
    assert.equal((await server.request('/asr-assets/private.txt')).status,404);
    assert.equal((await server.request('/asr-assets/tinyasr.wasm','GET',undefined,{Origin:'https://untrusted.example'})).status,403);
  }finally{if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});

test('recorded transcript ingestion preserves ASR passes, source attribution and term review across restart',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'workbrain-recorded-'));let server;
  try{
    server=await startServer(dir);
    const raw='WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nSystem audio: The boss service handles requests.\n\n00:00:05.000 --> 00:00:07.000\nMicrophone: I will review the test.\n';
    const initial=raw.replace('handles','processes');
    const payload={title:'Synthetic recording',date:'2026-01-01',transcript:raw,sourceFormat:'vtt',consent:true,recording:{provider:'tinyasr',language:'en',pass:'second-pass',durationMs:8000,sources:['system','microphone'],recordingConsent:true,initialLiveTranscript:initial}};
    const denied=await server.request('/api/meetings','POST',{...payload,recording:{...payload.recording,recordingConsent:false}});assert.equal(denied.status,400);
    const badSource=await server.request('/api/meetings','POST',{...payload,recording:{...payload.recording,sources:['system']}});assert.equal(badSource.status,400);
    const created=await server.request('/api/meetings','POST',payload);assert.equal(created.status,201);const m=created.data;
    assert.equal(m.transcript,raw);assert.equal(m.recording.initialLiveTranscript,initial);assert.equal(m.recording.audioRetainedByServer,false);
    assert.ok(m.actions.some(a=>a.evidence.speaker==='Microphone'));assert.equal(m.corrections[0].quote,'boss');
    const reviewed=await server.request('/api/meetings/'+m.id+'/corrections/'+m.corrections[0].id,'PUT',{version:0,state:'accepted'});assert.equal(reviewed.status,200);
    const manual=await server.request('/api/meetings/'+m.id+'/corrections','POST',{revision:reviewed.data.revision,quote:'review the test',entityId:'bf'});assert.equal(manual.status,200);
    const reprocessed=await server.request('/api/meetings/'+m.id+'/reprocess','POST',{});assert.equal(reprocessed.status,200);assert.equal(reprocessed.data.corrections.length,2);assert.equal(reprocessed.data.corrections[0].state,'accepted');
    await server.stop();server=await startServer(dir);
    const exported=await server.request('/api/export');assert.equal(exported.data.schemaVersion,4);const saved=exported.data.meetings[0];assert.equal(saved.transcript,raw);assert.equal(saved.recording.initialLiveTranscript,initial);assert.equal(saved.corrections[0].state,'accepted');
  }finally{if(server)await server.stop();await rm(dir,{recursive:true,force:true})}
});
