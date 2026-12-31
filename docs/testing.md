# Acceptance testing — v0.6.0

Run these checks with fictional data only before adopting WorkBrain on a work device. Node.js >=22.13 is required; no package install or API key is needed.

```sh
npm test
npm start
```

Open http://127.0.0.1:8787. The 33 automated tests exercise the engine, local HTTP/SQLite persistence, MCP subprocess, consent, review, retrieval, model adapter contracts and UI rendering with a simulated DOM. They do not certify real browser, live editor, or real Ollama model compatibility.

## Default local mode

- [ ] In Glossary, create a fictional system and alias; save and verify both display.
- [ ] In Meetings, try to save without confirming permission; expect the import to be blocked. Confirm permission and save the synthetic transcript in README.
- [ ] Open the meeting and compare the raw transcript, extracted claims and source excerpts. Mark a claim verified; set an effective date. Ask about it with Verified only and test an earlier as-of date.
- [ ] Import a UTF-8 VTT or SRT file with a speaker and timestamp. Check the original transcript and its displayed source attribution.
- [ ] Track a candidate action with a due date today, then mark it done. Confirm it appears and disappears from the due list as appropriate.
- [ ] Reprocess the meeting and restart the app. Check that the original transcript, unchanged reviewed claims and tracked actions survive.
- [ ] Export JSON from Settings. Check schema version 3 and confirm transcript, review and tracking records are included. Protect or delete the test export.

## Optional integrations

- [ ] With an approved installed local embedding model, follow README configuration and try a paraphrased query. Confirm actual hybrid mode; stop Ollama and check keyword fallback.
- [ ] With an approved local chat model, inspect generated summaries and cited answers. Compare citations to raw text. Confirm No AI generation skips chat.
- [ ] With an approved MCP client, follow README token setup; search verified claims and inspect context audit. Test a missing/wrong token and confirm denial. Do not enable unreviewed access unless explicitly authorized.

Real-world recording, live GitHub/Jira/Teams synchronization and external notifications are not implemented. Do not use real work content without organizational approval. The database and exports are not encrypted by WorkBrain.
