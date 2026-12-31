# WorkBrain development progress

| Milestone | Status | Verification |
|---|---|---|
| MVP v0.1 — local transcript, glossary, retrieval | Complete | 8 automated tests |
| Phase 1 v0.2 — review and temporal evidence | Implemented | 10 automated tests; exact evidence, review optimistic concurrency, restart, reprocess, temporal filtering |
| Phase 2 v0.3 — hybrid semantic retrieval | Implemented | 15 automated tests; fixture-based semantic retrieval, filtering, bounded cache, fallback and Ollama request contract; real model evaluation pending |
| Phase 3 v0.4 — structured local LLM | Implemented | 20 automated tests; strict JSON/quote checks, synthetic adapter API, fallback, retention controls; real-model evaluation pending |
| Phase 4 v0.5 — developer workflow | Implemented local scope | 26 automated tests; local MCP subprocess, protected read-only context API, structured references, metadata audit; live GitHub/Jira synchronization not configured |
| Phase 5 v0.6 — meeting workflow | Implemented local scope | 33 automated tests across all phases; consent-gated imports, caption provenance, action persistence, dashboard and UI rendering smoke. Real browser/editor/model validation pending |

External provider/model availability and employer consent must be verified before processing real work material.

| Recorder milestone | Status | Verification |
|---|---|---|
| v0.7 — dual-source recording | Implemented | 36 automated tests; device selection, WAV, lifecycle, local-only capture; actual Mac audio devices pending |
| v0.8 — TinyASR local integration | Implemented adapter | 40 automated tests, real upstream runtime/model build and Mac acceptance pending |
| v0.9 — recorder to knowledge workflow | Implemented local scope | 45 automated tests; save/restart/export, source provenance, annotation review, default audio discard UI; real Mac and ASR acceptance pending |

- Mac acceptance runner: one command runs regression, BlackHole presence, fake-input real browser smoke and local TinyASR synthetic inference with isolated data and local JSON report. Mac/browser/model stages are unverified here and report SKIP if unavailable.
