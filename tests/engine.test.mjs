import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processTranscript, searchContext, seedEntities } from '../engine.mjs';

const fictionalTranscript = [
  'Alex: BOS stores retry identifiers for test requests.',
  'Morgan: We should use a narrower retry policy for BOS.',
  'Alex: We agreed to document the BOS retry policy.',
  'Morgan: I will add a duplicate request test.',
  'Alex: ZQTEST is an unfamiliar acronym.',
].join('\n');
const fixture = { title: 'Synthetic test meeting', date: '2026-12-30', transcript: fictionalTranscript };

test('recognizes a canonical name and a glossary alias without substring matches', () => {
  const glossary = [{ id: 'abc', name: 'Example Test Service', aliases: ['ETS'], type: 'system', description: 'Synthetic test entity' }];
  assert.deepEqual(processTranscript({ transcript: 'ETS handles test requests.' }, glossary).mentions, ['abc']);
  assert.deepEqual(processTranscript({ transcript: 'Example Test Service handles requests.' }, glossary).mentions, ['abc']);
  assert.deepEqual(processTranscript({ transcript: 'SETS is a different word.' }, glossary).mentions, []);
});

test('extracts candidate decisions, actions and unknowns with source evidence', () => {
  const result = processTranscript(fixture, seedEntities);
  assert.ok(result.summary.trim());
  assert.ok(result.mentions.includes('bos'));
  assert.ok(result.decisions.some(d => d.status === 'proposed' && /retry policy/i.test(d.text)));
  assert.ok(result.decisions.some(d => d.status === 'accepted' && /document/i.test(d.text)));
  assert.ok(result.actions.some(a => /duplicate request test/i.test(a.text)));
  assert.ok(result.unknowns.includes('ZQTEST'));
  assert.ok(!result.unknowns.includes('BOS'));
  for (const claim of [...result.knowledge, ...result.decisions, ...result.actions]) {
    assert.equal(typeof claim.sourceQuote, 'string');
    assert.ok(fictionalTranscript.includes(claim.sourceQuote), 'Candidate evidence must be present in supplied transcript');
    assert.ok(claim.status);
  }
});

test('speech near-match is a suggestion, not a confirmed mention', () => {
  const transcript = 'The boss service processes test requests.';
  const result = processTranscript({ transcript }, seedEntities);
  assert.ok(!result.mentions.includes('bos'));
  assert.ok(result.knowledge.some(k => k.status === 'needs_review' && /transcription correction/i.test(k.text)));
});

test('retrieval recognizes aliases, returns traceable relevant excerpts and excludes unrelated meeting', () => {
  const relevant = { id: 'meeting-a', ...fixture, ...processTranscript(fixture, seedEntities) };
  const unrelatedBase = { title: 'Cafeteria plans', date: '2026-12-30', transcript: 'Friday has sandwiches and juice.' };
  const unrelated = { id: 'meeting-b', ...unrelatedBase, ...processTranscript(unrelatedBase, seedEntities) };
  const results = searchContext({ query: 'Booking Orchestration System retry policy', meetings: [unrelated, relevant], entities: seedEntities });
  assert.ok(results.some(r => r.meetingId === relevant.id && /retry policy/i.test(r.text)));
  assert.ok(!results.some(r => r.meetingId === unrelated.id));
  assert.ok(results.every(r => r.title && r.text && r.kind && r.score > 0));
  assert.deepEqual(searchContext({ query: 'xqznonexistent', meetings: [relevant], entities: seedEntities }), []);
});

test('engine handles empty input', () => {
  const result = processTranscript({}, []);
  assert.deepEqual(result.mentions, []);
  assert.deepEqual(result.knowledge, []);
  assert.deepEqual(searchContext({ query: '' }), []);
});

test('negated or conditional agreement is not marked accepted', () => {
  for (const transcript of [
    'Alex: We have not agreed to remove the retry policy.',
    'Morgan: If we agreed to change the policy, we would need review.',
  ]) {
    const output = processTranscript({ transcript }, seedEntities);
    assert.ok(!output.decisions.some(d => d.status === 'accepted'), 'Unconfirmed agreement should not be treated as accepted');
  }
});

test('exact evidence spans preserve raw whitespace and separate sentences',()=>{
  const transcript='  Alex: Service uses   queue A. Service stores test IDs.\r\n';
  const result=processTranscript({transcript},[]);
  assert.equal(result.knowledge.length,2);
  for(const c of result.knowledge)assert.equal(transcript.slice(c.evidence.start,c.evidence.end),c.sourceQuote);
});
