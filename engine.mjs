import { transcriptLines, provenanceForSpan } from './meeting.mjs';
import { currentClaimIds } from './review.mjs';
// Local, deterministic baseline. It does not send data to any external service.
export const seedEntities = [
  { id: 'bos', name: 'Booking Orchestration System', aliases: ['BOS', 'Booking Orchestration'], type: 'system', description: 'User-provided expansion; verify technical details against internal sources.' },
  { id: 'bf', name: 'Booking Fulfilment', aliases: ['BF', 'BF Team', 'Booking Fulfillment'], type: 'team', description: 'User-provided team shorthand; verify scope against internal sources.' },
  { id: 'dcoi', name: 'DCOI', aliases: ['DCOI'], type: 'team', description: 'User-provided acronym; full name and scope not yet confirmed.' },
];

const STOP = new Set('a an the and are as at be been but by can could did do does for from had has have how i if in into is it its me of on or our please should so some than that their them then there these they this those to up us was we were what when where which who will with would you your về của và ở là cho trong tại với một những được các có tôi mình thì làm gì không đã sẽ'.split(' '));
const USUAL_ACRONYMS = new Set('AI API AWS URL URI HTTP HTTPS SQL JSON YAML XML HTML CSS JS TS UI UX ID IDs PR PRS QA CI CD UAT PROD DEV TEST UTC GMT VPN SSO MFA JWT SDK CLI CPU RAM DB DNS SLA SLO KPI ETA FYI ASAP TODO WIP OK AM PM UTC REST CRUD GET POST PUT DELETE PATCH LLM RAG MVP PII RBAC JWT TCP IP CSV PDF UTF ISO ADR'.split(' ').map(s => s.toUpperCase()));
const NORMALIZE = s => String(s ?? '').normalize('NFKC').toLocaleLowerCase('en').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = s => NORMALIZE(s).match(/[\p{L}\p{N}]+/gu)?.filter(t => !STOP.has(t) && (t.length > 1 || /^\d+$/.test(t))) || [];
const escapeRE = str => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function hasAlias(text, alias) {
  const a = NORMALIZE(alias);
  if (!a) return false;
  return new RegExp('(?:^|[^\\p{L}\\p{N}])' + escapeRE(a) + '(?=$|[^\\p{L}\\p{N}])', 'iu').test(NORMALIZE(text));
}
function termsFor(entity) {
  return [...new Set([entity.name, ...(Array.isArray(entity.aliases) ? entity.aliases : []), entity.id].filter(Boolean))];
}
function matchingEntities(text, entities) {
  return entities.filter(entity => termsFor(entity).some(alias => hasAlias(text, alias)));
}
function spokenSuggestions(text, entities) {
  // Speech near-matches are intentionally only suggestions, never automatically corrected.
  const suggestions = [];
  const rules = [
    ['bos', /\b(?:boss|bee oh ess)\b/i, /\b(?:booking|request|order|service|token|orchestrat\w*|idempotency|system|api)\b/i],
    ['bf', /\b(?:bee eff|bee f)\b/i, /\b(?:booking|fulfil\w*|team|order|service)\b/i],
    ['dcoi', /\b(?:dee see oh eye|d c o i)\b/i, /\b(?:team|project|service|system|work)\b/i],
    ['esky', /\b(?:es key|e sky)\b/i, /\b(?:service|booking|request|order|system|api)\b/i],
  ];
  for (const entity of entities) {
    const rule = rules.find(([id]) => id === NORMALIZE(entity.id) || termsFor(entity).some(alias => NORMALIZE(alias) === id));
    if (!rule || !rule[2].test(text) || termsFor(entity).some(alias => hasAlias(text, alias))) continue;
    const match = text.match(rule[1]);
    if (match) suggestions.push({ text: `Possible transcription correction: “${match[0]}” → “${entity.name}”. Verify against the original recording.`, sourceQuote: text.trim().slice(0, 500), status: 'needs_review' });
  }
  return suggestions;
}
function segmentsOf(transcript) {
  const stripped = String(transcript ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  // Keep speaker attribution and punctuation; split sentence boundaries only if followed by a likely new sentence.
  return stripped.split(/\n+|(?<=[.!?])\s+(?=[\p{Lu}\d])/u).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}
function quote(segment) { return segment.slice(0, 1200); }
function statement(segment) {
  return segment.replace(/^\s*(?:\[\d{1,2}:\d{2}(?::\d{2})?\]\s*)?(?:Speaker\s+\d+|[A-Za-z][\w .'-]{0,35}):\s*/i, '').trim();
}
const ACTION = /\b(?:action(?: item)?[:\s]|follow[ -]?up|need(?:s)? to|i(?:'ll| will)|we(?:'ll| will)|(?:please|must)\s+\w+|assigned to|due (?:on|by)|to do|todo|can you|owner:)\b|(?:cần|sẽ|phải)\s+(?:kiểm tra|làm|gửi|xác nhận|triển khai)/i;
const DECISION_ACCEPTED = /\b(?:we (?:have )?(?:decided|agreed|approved)|decision (?:is|was):?|agreed to|approved to|confirmed (?:that|we)|final decision|will proceed with|settled on)\b|(?:đã (?:thống nhất|quyết định|chốt))/i;
const DECISION_PROPOSED = /\b(?:we should|i (?:suggest|propose|recommend)|(?:should|could) (?:use|move|remove|change|keep|prefer|switch|implement|forward|add|adopt|avoid|replace)|proposal|option [a-z1-9]|recommend(?:ation)?|propos(?:e|ed|al)|rather than|instead of)\b|(?:đề xuất|nên)/i;
const FACT = /\b(?:is|are|has|have|uses?|requires?|supports?|depends? on|stores?|returns?|calls?|sends?|receives?|maps?|processes?|contains?|handles?|provides?|currently|because|means|works|fails|does not|doesn't|cannot|can’t|integrates?|configured|deployed|implemented)\b|(?:hiện tại|bởi vì|sử dụng|lưu trữ)/i;
const QUESTION = /\?\s*$|^(?:how|what|why|when|where|who|could we|should we|can we|is it|are we)\b/i;
function statusFor(segment, matcher) {
  if (matcher === DECISION_ACCEPTED) return 'accepted';
  if (matcher === ACTION) return /\b(?:completed|done|closed|resolved)\b/i.test(segment) ? 'completed' : 'open';
  if (matcher === DECISION_PROPOSED) return 'proposed';
  return 'needs_review';
}
function uniqueItems(items) {
  const seen = new Set();
  return items.filter(i => {
    const key = NORMALIZE(i.text);
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
export function processTranscript({ title = '', date = '', transcript = '', sourceFormat='text' } = {}, entities = seedEntities) {
  // All extracted claims are source excerpts; no fabricated facts or participants.
  const raw=String(transcript??'');
  const lines=transcriptLines(raw,sourceFormat);
  const segments=lines.flatMap(line=>{
    const original=raw.slice(line.start,line.end);
    const matches=[...original.matchAll(/.+?(?:[.!?](?=\s+[\p{Lu}\d])|$)/gu)];
    return matches.map(m=>{const trimmed=m[0].trim();const start=line.start+m.index+m[0].indexOf(trimmed);return {text:trimmed.replace(/\s+/g,' '),start,end:start+trimmed.length,speaker:line.speaker,startMs:line.startMs,endMs:line.endMs};}).filter(x=>x.text);
  });
  const sourceText=sourceFormat==='text'?transcript:lines.map(l=>l.text+' '+(l.speaker||'')).join('\n');
  const mentions = matchingEntities(`${title}\n${sourceText}`, entities).map(e => e.id);
  const decisions = [], actions = [], knowledge = [], ranked = [];
  for (let index = 0; index < segments.length; index++) {
    const segment=segments[index];
    const evidence={start:segment.start,end:Math.min(segment.end,segment.start+1200),speaker:segment.speaker,startMs:segment.startMs,endMs:segment.endMs};
    const sourceQuote=raw.slice(evidence.start,evidence.end);
    const text = statement(segment.text.replace(/^<v\s+[^<>]{1,80}>/i,'').replace(/<\/v>$/i,''));
    const item = status => ({ text: text.slice(0, 950), sourceQuote, evidence, status });
    if (!text) continue;
    const entitiesHere = matchingEntities(text, entities);
    const isQuestion = QUESTION.test(text);
    const rejected = /\b(?:not(?: yet)? (?:agreed?|approved?|decided?|confirmed?)|no decision|(?:haven't|hasn't|didn't|don’t|don't|doesn't|wasn't|weren't) (?:yet )?(?:agree[d]?|approve[d]?|decide[d]?|confirm(?:ed)?)|never (?:agreed|approved|decided)|(?:might|may|could|should) (?:have )?(?:agreed|agree|approve|decide)|(?:if|whether) (?:we|they|the team) (?:have )?(?:agreed|approved|decided))\b/i.test(text);
    const accepted = !isQuestion && !rejected && (DECISION_ACCEPTED.test(text) || /^\s*(?:final decision|approved decision|accepted decision):/i.test(segment.text));
    const proposed = !isQuestion && !accepted && (DECISION_PROPOSED.test(text) || /^\s*(?:proposal|proposed decision|decision):/i.test(segment.text));
    const action = ACTION.test(text) || /^\s*(?:action(?: item)?|todo|follow[ -]?up):/i.test(segment.text) || /^\s*(?:action(?: item)?|todo|follow[ -]?up):/i.test(text);
    if (accepted || proposed) decisions.push(item(statusFor(text, accepted ? DECISION_ACCEPTED : DECISION_PROPOSED)));
    else if ((rejected || isQuestion) && /\b(?:agreed?|approve[d]?|decision|decided?|confirmed?)\b/i.test(text)) decisions.push(item('needs_review'));
    if (action) actions.push(item(statusFor(text, ACTION)));
    if (!isQuestion && FACT.test(text) && !accepted && !proposed) knowledge.push(item('needs_review'));
    if (!isQuestion) knowledge.push(...spokenSuggestions(text, entities).map(x=>({...x,sourceQuote,evidence})));
    const weight = 1 + entitiesHere.length * 2 + (accepted ? 4 : proposed ? 3 : 0) + (action ? 2 : 0) + (!isQuestion && FACT.test(text) ? 1 : 0) + (text.length >= 25 && text.length <= 350 ? 1 : 0);
    ranked.push({ text: text.slice(0, 360), weight: isQuestion ? weight * .6 : weight, index });
  }
  const top = ranked.sort((a,b) => b.weight-a.weight || a.index-b.index).slice(0,5).sort((a,b) => a.index-b.index).map(s => s.text);
  const acronymCandidates = new Set((String(title) + '\n' + String(sourceText)).match(/\b[A-Z][A-Z0-9]{1,9}\b/g) || []);
  const unknowns = [...acronymCandidates].filter(a => !USUAL_ACRONYMS.has(a) && !entities.some(e => termsFor(e).some(alias => hasAlias(alias,a))) && !/^\d+$/.test(a)).slice(0,25);
  return {
    summary: top.join('\n') || 'No transcript content provided.',
    mentions,
    knowledge: uniqueItems(knowledge).slice(0,30),
    decisions: uniqueItems(decisions).slice(0,25),
    actions: uniqueItems(actions).slice(0,25),
    unknowns,
  };
}

function meetingFacts(meeting) {
  const p = meeting.result || meeting.processed || meeting.analysis || meeting;
  const id = meeting.id ?? meeting.meetingId ?? p.id ?? null;
  const title = meeting.title || p.title || 'Untitled meeting';
  const date = meeting.date || p.date || null;
  const out = [];
  const append = (kind, value, sourceQuote = '') => {
    const text = typeof value === 'string' ? value : value?.text || value?.summary || '';
    if (!text || !text.trim()) return;
    const source = value?.sourceQuote || sourceQuote || (kind === 'transcript' ? text : null);
    out.push({ title, text: text.trim().slice(0, 1800), meetingId: id, kind, date, status: value?.status || null, claimId:value?.id||null, reviewState:value?.review?.state||null, tracking:value?.tracking||null, evidence:value?.evidence||null, effectiveFrom:value?.review?.effectiveFrom||null, effectiveTo:value?.review?.effectiveTo||null, sourceQuote: source ? source.slice(0, 2500) : null, indexText: [text, source].filter(Boolean).join(' ') });
  };
  append('summary', p.summary);
  for (const kind of ['knowledge','decisions','actions']) {
    for (const value of Array.isArray(p[kind]) ? p[kind] : []) append(kind === 'decisions' ? 'decision' : kind === 'actions' ? 'action' : 'knowledge', value);
  }
  // Fallback for facts not extracted by heuristics. Group sentences by 2 to preserve nearby context.
  const raw=String(meeting.transcript || p.transcript || meeting.rawTranscript || '');
  const lines=transcriptLines(raw,meeting.sourceFormat||'text');
  // Exact bounded spans, with a small overlap to keep evidence near chunk boundaries.
  for(let start=0;start<raw.length;){
    let end=Math.min(start+1400,raw.length);
    if(end<raw.length){const boundary=raw.lastIndexOf('\n',end-1);if(boundary>start+500)end=boundary+1;}
    const sourceQuote=raw.slice(start,end);
    append('transcript',{text:sourceQuote,sourceQuote,evidence:{start,end,meetingId:id,...provenanceForSpan(lines,start,end)}});
    if(end===raw.length)break;
    start=end-100;
  }
  // Accepted term annotations enhance retrieval but never rewrite transcripts or verify claims.
  for(const c of meeting.corrections||[]){
    if(c.state!=='accepted'||raw.slice(c.start,c.end)!==c.quote)continue;
    append('term-annotation',{text:`Human-confirmed term annotation: “${c.quote}” → “${c.entityName}”. The original transcript is unchanged; this is not a verified technical claim.`,sourceQuote:c.quote,status:'term-confirmed',evidence:c.evidence});
  }
  return out;
}
export function rankCandidates({query = '', meetings = [], entities = seedEntities, verifiedOnly=false, asOf=null, includeUnmatched=false} = {}) {
  const q = NORMALIZE(query);
  if (!q) return [];
  const linked = matchingEntities(q, entities);
  // A recognized alias contributes once through entityScore rather than once for every word in its full name.
  const matchedAliasTokens = new Set(linked.flatMap(e => termsFor(e).filter(alias => hasAlias(q, alias)).flatMap(tokens)));
  const queryTokens = [...new Set(tokens(q))].filter(t => !matchedAliasTokens.has(t));
  const active=currentClaimIds(meetings,asOf);
  const candidates = meetings.filter(m=>!asOf||m.date<=asOf).flatMap(meetingFacts).filter(r=>{
    if(verifiedOnly)return r.claimId&&active.has(r.claimId);
    return r.reviewState!=='rejected'&&(r.reviewState!=='verified'||active.has(r.claimId));
  });
  for (const e of verifiedOnly?[]:entities) {
    if (includeUnmatched || matchingEntities(q, [e]).length || (queryTokens.length && queryTokens.some(t => tokens(`${e.name} ${e.description || ''}`).includes(t)))) {
      candidates.push({title: e.name, text: `${e.name}${e.description ? ': '+e.description : ''}${e.aliases?.length ? ' (Aliases: ' + e.aliases.join(', ') + ')' : ''}`, meetingId:null, kind:'entity', date:null, status:e.status || null, sourceQuote:null, indexText: [e.name, e.description, ...(e.aliases || [])].filter(Boolean).join(' ')});
    }
  }
  const kindBonus = {decision: 1.6, knowledge: 1.2, action: 1, summary: .8, transcript: .1, entity: .5};
  const ranks = candidates.map((r,index) => {
    const wordset = new Set(tokens(r.indexText));
    const titleWords = new Set(tokens(r.title));
    const lexical = queryTokens.reduce((acc,t) => acc + (wordset.has(t) ? 2 + Math.min(t.length,10) / 10 : titleWords.has(t) ? .4 : 0), 0);
    const entityScore = linked.reduce((acc,e) => acc + (termsFor(e).some(alias => hasAlias(r.indexText, alias)) ? 4 : termsFor(e).some(alias => hasAlias(r.title, alias)) ? .8 : 0), 0);
    const exact = q.length > 2 && NORMALIZE(r.indexText).includes(q) ? 5 : q.length > 2 && NORMALIZE(r.title).includes(q) ? .75 : 0;
    const correctionPenalty = /^Possible transcription correction:/i.test(r.text) ? 1.5 : 0;
    const score = Math.max(0,lexical + entityScore + exact - correctionPenalty);
    const structuredEvidence = queryTokens.some(t => wordset.has(t)) || entityScore > 1;
    return { title:r.title, text:r.text, meetingId:r.meetingId, kind:r.kind, status:r.status, claimId:r.claimId||null, reviewState:r.reviewState||null, tracking:r.tracking?{state:r.tracking.state,assignee:r.tracking.assignee,dueDate:r.tracking.dueDate}:null, evidence:r.evidence||null, effectiveFrom:r.effectiveFrom||null,effectiveTo:r.effectiveTo||null, sourceQuote:r.sourceQuote, date:r.date, candidateText:r.indexText.slice(0,4000), candidateIndex:index, titleOnly:!structuredEvidence, score:score ? Math.round((score + (structuredEvidence ? kindBonus[r.kind] || 0 : 0) + (r.reviewState==='verified'?2:0))*100)/100 : 0 };
  }).filter(r => includeUnmatched||r.score > 0).sort((a,b) => b.score-a.score || (b.date||'').localeCompare(a.date||'') || a.text.length-b.text.length);
  return ranks;
}
export function selectRanked(ranks, limit=12) {
  const selected = [];
  const titleOnlyCount = new Map();
  for (const r of ranks) {
    const norm = NORMALIZE(r.text);
    const wordset = new Set(tokens(norm));
    const similar = selected.some(prior => {
      if (r.meetingId !== prior.meetingId || (r.status && prior.status && r.status !== prior.status)) return false;
      const pnorm = NORMALIZE(prior.text);
      if (norm === pnorm) return true;
      const pset = new Set(tokens(pnorm));
      const intersection = [...wordset].filter(t => pset.has(t)).length;
      const union = new Set([...wordset,...pset]).size;
      // Preserve differently classified structured facts, but avoid transcript/summary echoes.
      const sameClassification = r.kind === prior.kind || ['summary','transcript'].includes(r.kind) || ['summary','transcript'].includes(prior.kind);
      return sameClassification && intersection >= 4 && union > 0 && (intersection / union >= .78 || intersection / Math.min(wordset.size,pset.size) >= .97 && Math.min(wordset.size,pset.size) >= 8);
    });
    if (similar) continue;
    if (r.titleOnly && r.meetingId !== null) {
      const count = titleOnlyCount.get(r.meetingId) || 0;
      if (count >= 1) continue;
      titleOnlyCount.set(r.meetingId,count+1);
    }
    const {titleOnly,candidateText,candidateIndex,...result} = r;
    selected.push(result);
    if (selected.length >= limit) break;
  }
  return selected;
}

export function searchContext(options={}) { return selectRanked(rankCandidates(options)); }

export function semanticQuery(query,entities=seedEntities) {
  const related=matchingEntities(query,entities).map(e=>e.name).filter(Boolean);
  return [query,...related].join(' ').slice(0,4000);
}
