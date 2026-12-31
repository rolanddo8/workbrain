# Architecture

## Scope

This single-user MVP is intentionally simple: a local browser UI plus a Node.js HTTP server using built-in SQLite. The engine is deterministic and can extract candidate knowledge without an API key, network, vector store, or cloud transcription service.

```mermaid
flowchart LR
  A[Authorized paste or TXT/VTT/SRT import] --> B[Node HTTP API]
  G[Entity glossary] --> E[Local extraction engine]
  B --> E
  B --> D[(Local SQLite)]
  E --> D
  Q[User question] --> R[Context retrieval]
  D --> R
  G --> R
  R --> S[Evidence-backed context]
```

The database is the source of truth for saved meetings and entities. Derived data can be regenerated from raw source when glossary information changes. The default mode does not contact an AI service. An optional separately installed local Ollama model can generate summaries and answers through an explicitly configured loopback URL.

## Knowledge model

| Object | Meaning | Authority |
|---|---|---|
| Entity | Canonical name, type, aliases, and descriptive context | User-maintained glossary |
| Meeting | Title, date, original transcript, extracted summary and content | Transcript is primary source |
| Mention | Link to recognized glossary entity | Algorithmic alias match |
| Knowledge | Candidate fact or notable statement derived from transcript | Unverified extraction |
| Decision | Candidate proposed or accepted choice | Check status and source, never assume implemented |
| Action | Candidate next step, often with an owner if stated | Check source and actual commitment |
| Unknown term | Potential acronym not in glossary | Requires user review |
| Ask result | Relevant retrieved context and supporting text | Derived, not a guaranteed true statement |

A future normalized model can separate temporal facts, claims, citations, and typed entity relationships. The key source relationship should remain:

```
Meeting -> raw transcript -> source extract -> derived claim
                          -> entity mention -> user-maintained glossary
```

## Processing

1. Preserve the original supplied meeting text.
2. Match known names and aliases. The glossary should expand through human verification rather than inferred expansions.
3. Extract candidate summary, knowledge, decisions, actions and unfamiliar terms using deterministic heuristics.
4. Associate retrieval results with the meeting and available source evidence.
5. Store extracted information and transcript together. Reprocessing updates derived fields, not the primary evidence.

A match can be ambiguous: "boss" could be a person in one conversation and a transcription error for BOS in another. Human review remains necessary. A candidate action can be speculative or conditional. There is no guarantee that all facts are extracted or that extracted results are correct.

## API

JSON request body for POST/PUT. API operations are local and intended for a single user.

| Method | Path | Contract |
|---|---|---|
| GET | `/api/state` | `{ meetings, entities }` |
| POST | `/api/meetings` | Accepts `{ title, date, transcript, consent:true, sourceFormat?, sourceName? }`; returns created meeting |
| DELETE | `/api/meetings/:id` | Removes meeting and derived meeting context |
| POST | `/api/meetings/:id/reprocess` | Regenerates candidate knowledge using current glossary |
| POST | `/api/entities` | Accepts `{ name, type, aliases, description }`; returns created entity |
| PUT | `/api/entities/:id` | Updates an entity |
| DELETE | `/api/entities/:id` | Removes glossary entity |
| POST | `/api/ask` | Accepts `{ query }`; returns `{ answer, sources, mode }` |
| GET | `/api/export` | JSON export |
| GET | `/api/status` | Model configuration, storage, and network mode |

A meeting contains `id`, `title`, `date`, `transcript`, `summary`, `mentions`, `knowledge`, `decisions`, `actions`, and `unknowns`. API consumers should use IDs for identity, never position in a list.

## Engine boundary

```js
import { seedEntities, processTranscript, searchContext } from "./engine.mjs";
```

- `seedEntities`: initial illustrative glossary.
- `processTranscript({ title, date, transcript }, entities)`: derive candidate knowledge and recognized or unknown terms.
- `searchContext({ query, meetings, entities })`: retrieve related evidence for answers.

The local engine is a replaceable boundary for future semantic retrieval and approved LLM use. If `OLLAMA_MODEL` is configured, the HTTP server sends a bounded transcript (up to 12,000 characters) and glossary names to the local model for summarization; question answers use the retrieved source set, limited per extract. The original remains untruncated in storage. Failed or empty model responses fall back to deterministic mode. The model is not used to confirm extracted claims, and citations must be verified.

## Human review and temporal knowledge (v0.2)

Each derived claim includes a stable ID tied to the meeting, classification, text and exact source span (UTF-16 offsets, end exclusive). The review object tracks state, optimistic version, effective dates, relationships, and append-only review events. It never replaces the extracted status or transcript. Legacy records are migrated locally at startup; ambiguous legacy spans cannot be verified. Reprocessing preserves unchanged review records and archives claims that disappear. Review history is retained in the export (currently schema version 4).

| Method | Path | Contract |
|---|---|---|
| PUT | `/api/meetings/:id/claims/:kind/:claimId` | `{state,version,note,effectiveFrom,effectiveTo,related:[{type,claimId}]}`; kinds: knowledge, decisions, actions; state: unreviewed, verified, rejected |
| POST | `/api/ask` | Optional `verifiedOnly` boolean and `asOf` YYYY-MM-DD; strict search returns only active verified claims |

Effective end dates are exclusive. Supersession is explicit, does not infer a relationship from conflicting wording, and applies while the superseding claim is active. Duplicate/conflict links are human-entered metadata, not automatic merging or resolution. The UI edits one relationship per claim; the API supports multiple. Review events are local user actions, not a cryptographically tamper-proof audit trail. The as-of filter applies to meeting/effective dates using current review metadata, not historical review state as known on that date.

## Hybrid retrieval (v0.3)

`rankCandidates` applies temporal/review filtering before lexical scores and glossary aliases. The optional `HybridRetriever` ranks at most 192 prefiltered candidates with lexical score + 8 × cosine similarity (threshold 0.65). It retains the existing deduplication step, limits returned sources to eight, and records semantic and lexical scores. It preserves exact raw excerpt spans (UTF-16 offsets). Raw transcript/summary results remain unreviewed.

The Ollama adapter is fixed to `http://127.0.0.1:11434/api/embed` with redirects disabled. `OLLAMA_EMBED_MODEL` is opt-in and must name an installed local model; disable any Ollama cloud routing independently. A bounded 512-vector in-memory cache keyed by hash of model and excerpt is cleared on workspace mutations. No embedding data is persisted or exported. Requests are bounded by 15 seconds, 24 excerpts per batch, 4,000 characters per input and vector dimension validation. Failure falls back to lexical retrieval. If the workspace mutates during embedding retrieval, the server reruns lexical search against the updated state.

`POST /api/ask` additionally accepts `lexicalOnly` (boolean). The response includes `retrieval: {mode, reason?, model?, indexed?, eligible?, partial?, threshold?}`; the `mode` field at the top level continues to indicate answer generation, not retrieval. `GET /api/status` reports `retrievalMode` and `embeddingModel` configuration. A configured model is not necessarily available. Unit tests use an injectable deterministic embedding adapter; evaluate a real installed model separately.

## Structured local AI (v0.4)

`llm.mjs` owns the local chat adapter, JSON schemas and independent runtime validation. The endpoint is fixed to loopback, rejects redirects and obvious cloud model names, and has no tools. Generation uses an 8,192-token requested context and 1,024-token output budget, 60-second timeout, up to 12,000 transcript characters plus bounded glossary for summaries, and up to eight 1,200-character exact evidence excerpts plus the query for answers. Character limits do not guarantee token counts for every tokenizer.

The optional `generatedSummary.points` array stores `{text,quote,start,end}` separately from the deterministic summary, with a truncation indicator. Quotes must be unique exact substrings of the supplied transcript. Legacy unvalidated model summaries are migrated away from the deterministic index. Answers use `sections: [{kind,text,citations:[{source,quote}]}]` and a formatted backwards-compatible `answer`. Evidence and inference require citations with valid source IDs and exact substrings of the evidence actually sent. Summary-only results cannot support citations. No claim is automatically human-verified or implemented based on generated text. Quotation validation is not semantic entailment checking; prompt-injection defenses are not a security guarantee.

`POST /api/ask` accepts optional `generate` (default true when a local model is configured), returning `generation: {mode,model?,reason?}`. Invalid model JSON/citations, missing evidence, unavailable model, or workspace mutation during generation trigger retrieval fallback. `OLLAMA_STORE_SUMMARY=0` prevents future model summaries and removes existing generated summaries on reprocess. The local database stores summaries, not Ask answers; old backups/exports and external Ollama logs are outside its deletion scope.

## Developer workflow (v0.5)

`developer.mjs` validates bearer credentials, read-only search inputs, and structured reference identifiers. `mcp-protocol.mjs` implements one read-only tool using legacy MCP initialization (2025-06-18, 2025-11-25) and discovery/per-request metadata for 2026-07-28. `mcp.mjs` is the newline-delimited JSON-RPC subprocess, making a bounded HTTP request only to the local WorkBrain server. See the [MCP specification](https://modelcontextprotocol.io/specification/2026-07-28) for protocol details. No model invocation or external fetch happens on the context route.

| Method | Path | Contract |
|---|---|---|
| POST | `/api/context/search` | Bearer token required: `{query,verifiedOnly=true,asOf?,limit=6}` (limit 1–8) |
| GET | `/api/context/audit` | Bearer token required; current 100 metadata events |
| PUT | `/api/meetings/:id/references` | Local UI: `{revision,references:[{provider,kind,key,label}]}`, optimistic revision, max 20 references |

Context API is disabled unless `WORKBRAIN_CONTEXT_TOKEN` is 32–128 URL-safe characters. `WORKBRAIN_ALLOW_UNREVIEWED=1` allows explicit unreviewed requests; default is denied. Responses include source spans and user-entered references, not complete transcripts. The database audit table contains time, operation, outcome and source count; bounded to 500 rows, excluded from exports, no query or token. It is not tamper-proof. Trusted-device UI routes remain unauthenticated, so the token is capability scoping for integrations and not complete multi-user access control. The MCP host may expose source text to its own model; approval must cover that downstream use.

Reference storage does not call GitHub/Jira, and no external credentials are configured. Manual references are not external verification. Live provider sync requires separate authorized integration and policy review.

## Meeting workflow (v0.6)

`meeting.mjs` validates explicit consent, source format and filename, parses recognized plain-text speaker/timing prefixes and WebVTT/SRT cues, and updates independent versioned action tracking. The browser reads a selected UTF-8 file locally and sends decoded source text without changing file line endings. Original source is immutable after import. Cue metadata is not interpreted as executable markup; evidence offsets remain UTF-16 indexes in raw text, and speaker/time attribution is best-effort, never inferred when missing. Raw retrieval excerpts may include cue markup as source evidence. The manual import route does not perform speech-to-text or recording.

| Method | Path | Contract |
|---|---|---|
| POST | `/api/meetings` | Existing fields + required `consent:true`, optional `sourceFormat:'text'|'vtt'|'srt'` and `sourceName` |
| POST | `/api/meetings/:id/consent` | `{consent:true}`; confirms an existing legacy meeting |
| PUT | `/api/meetings/:id/actions/:claimId/tracking` | `{version,state,assignee,dueDate,note}` with state untracked/open/in_progress/done/cancelled |

Legacy imports without attestation remain visible locally, but are filtered out from both search and model processing until consent is confirmed. Export (currently schema version 4) contains consent, reference and tracking metadata. Action tracking is independent of extracted status/review and has optimistic version checks and history. Unchanged claim IDs retain tracking through reprocessing; disappeared claims remain archived. The dashboard displays local-calendar due/overdue tracked actions; no notifications are sent outside WorkBrain. The consent record is user-attested, not independent legal proof.

## Future phases

1. **Review and temporal knowledge (implemented in v0.2):** persisted human review, exact evidence spans, version history, effective dates and explicit duplicate/conflict/supersession links. Automatic conflict inference is intentionally not enabled.
2. **Semantic retrieval (implemented in v0.3):** optional local Ollama embeddings, lexical/alias fusion and strict review filters. Synthetic fixture tests validate integration; real local model evaluation is still required before workplace use.
3. **Optional local LLM pipeline (implemented in v0.4):** structured schema checks, exact quote validation, data-role isolation, bounded context, fallback, retention control. Tests use a synthetic model adapter; real-model performance and injection resistance require separate evaluation.
4. **Developer workflow (implemented local scope in v0.5):** read-only token-protected API/MCP, manual safe GitHub/Jira references, bounded metadata audit. Live external synchronization requires separate authorization. No automatic code changes.
5. **Meeting workflow (implemented local scope in v0.6):** consent-gated paste/TXT/VTT/SRT imports, exact source speaker/time provenance, versioned action tracking and dashboard due reminders. Recording, speech-to-text and external notifications are not enabled.

## Security and operations

- Loopback-only local HTTP, one user, trusted device. No authentication or tenant isolation is promised by this MVP.
- File/database persistence is not encryption. Backups must be protected too.
- Treat transcripts as untrusted text; browser output must escape it. It must never become executable code or instructions to a future model.
- Respect employer confidentiality, consent, and retention rules. Local storage does not override organisational policy.
- For deployments beyond a personal workstation, first design authentication, authorization, transport encryption, access logging, storage encryption, backup and restore, and data deletion procedures.

## Local recorder (v0.7)

Separate /recorder page uses Web Audio and getUserMedia only after explicit consent. Input device IDs are selected in the browser, never sent to the server. The 16 kHz mono AudioWorklet emits 200 ms sample blocks; independent tracks contain aligned approximate recording-relative audio. WAV download uses 16-bit PCM; memory-only tracks are bounded to 60 minutes. Test mode discards samples. Live transcription is optional in v0.8. Real macOS browser/audio-device acceptance tests remain required.


## TinyASR integration (v0.8)

The app uses a fixed upstream single-thread WASM ABI (c2e03f26442ab2e4b9e14c3919a85eede2f86d84) and pinned model assets (444b8ff30da9237f4b0e9532bf483d158dde40cb), installed explicitly outside the code repository. `asr-worker.js` wraps the TinyASR session/file C functions and passes PCM samples entirely inside the local browser. Each input has an independent Worker and word buffer (commit, replace, partial events); no model code executes on the WorkBrain server. `asr.js` bounds pending calls, validates timestamps and joins final words into source-labelled VTT cues. A second-pass file decoder processes chunks of retained 16-bit samples with bounded message sizes. Live failure leaves audio available, and invalid results do not masquerade as a successful transcript. Only fixed local model asset paths are served; the recorder and worker allow WASM under their CSP. No cloud fallback or speaker identity inference.


## Recorded meeting pipeline (v0.9)

Recorder POSTs only the selected VTT pass and metadata to `/api/meetings`, never PCM. The optional initial live VTT remains separate from the selected second-pass source and is not indexed. Server validates explicit consent, source labels and cue duration, and runs the existing engine and optional local AI. Export schema 4 includes the recording provenance and annotations. Timing is approximate relative to recording start; system/microphone are not identity claims.

`corrections.mjs` suggests contextual near-matches, permits a manual unique exact utterance span to be mapped to a glossary entity, and records independently versioned review events. No source text is changed, and accepted annotations appear only in non-verified retrieval, never as verified technical claims. Reprocessing preserves existing annotations and adds new candidates. The annotation limit is 100 per recording.

| Method | Path | Contract |
|---|---|---|
| POST | `/api/meetings` | Optional `recording:{provider:'tinyasr',language:'en'|'vi',pass:'live'|'second-pass',durationMs,sources,recordingConsent:true,initialLiveTranscript?}` with VTT and explicit transcript consent |
| POST | `/api/meetings/:id/corrections` | `{revision,quote,entityId}` unique exact utterance |
| PUT | `/api/meetings/:id/corrections/:id` | `{version,state:'pending'|'accepted'|'rejected'}` |

The browser discards retained audio upon successful save unless the user explicitly keeps it in the tab. Failed requests preserve audio. No automatic speech identity recognition, meeting auto-join, platform-specific recording, or cloud fallback.
