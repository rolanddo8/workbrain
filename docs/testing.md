# Acceptance testing — v0.9.0

Run these checks with fictional data only before adopting WorkBrain on a work device. Node.js >=22.13 is required; no package install or API key is needed.

```sh
npm test
npm start
```

Open http://127.0.0.1:8787. The 46 automated tests exercise the engine, local HTTP/SQLite persistence, MCP subprocess, consent, review, retrieval, model adapter contracts and UI rendering with a simulated DOM. They do not certify real browser, live editor, or real Ollama model compatibility.

## Default local mode

- [ ] In Glossary, create a fictional system and alias; save and verify both display.
- [ ] In Meetings, try to save without confirming permission; expect the import to be blocked. Confirm permission and save the synthetic transcript in README.
- [ ] Open the meeting and compare the raw transcript, extracted claims and source excerpts. Mark a claim verified; set an effective date. Ask about it with Verified only and test an earlier as-of date.
- [ ] Import a UTF-8 VTT or SRT file with a speaker and timestamp. Check the original transcript and its displayed source attribution.
- [ ] Track a candidate action with a due date today, then mark it done. Confirm it appears and disappears from the due list as appropriate.
- [ ] Reprocess the meeting and restart the app. Check that the original transcript, unchanged reviewed claims and tracked actions survive.
- [ ] Export JSON from Settings. Check schema version 4 and confirm transcript, review and tracking records are included. Protect or delete the test export.

## Optional integrations

- [ ] With an approved installed local embedding model, follow README configuration and try a paraphrased query. Confirm actual hybrid mode; stop Ollama and check keyword fallback.
- [ ] With an approved local chat model, inspect generated summaries and cited answers. Compare citations to raw text. Confirm No AI generation skips chat.
- [ ] With an approved MCP client, follow README token setup; search verified claims and inspect context audit. Test a missing/wrong token and confirm denial. Do not enable unreviewed access unless explicitly authorized.

Live GitHub/Jira/Teams synchronization and external notifications are not implemented. Do not use real work content without organizational approval. The database and exports are not encrypted by WorkBrain.


## One-command Mac acceptance

Run `npm run test:mac` on an approved Mac with Chrome or Edge installed. Optional TinyASR checks require English assets installed via README. The runner uses a temporary database and browser profile, fake microphone, and synthetic macOS speech; results are reported as PASS, FAIL or SKIP in the terminal and `data/test-reports/`. A skipped test is not certified. Physical audio routing remains a short interactive test below.

## Recorder and TinyASR — Mac acceptance

- [ ] Confirm organization and participant approval. Use a fictional test call or your own non-confidential speech.
- [ ] Configure Audio MIDI Setup Multi-Output Device (headphones + BlackHole). Open Record meeting, confirm permission and list inputs. Select separate system and mic devices.
- [ ] Run input test. Play known speech through system output and speak into your mic; levels must respond independently. Verify the test retains no WAV.
- [ ] Select Record audio only. Start/stop and download both WAV files; listen to verify correct routing and approximate alignment. Confirm discard clears tracks. Try a disconnected source and verify recording stops.
- [ ] Install pinned local TinyASR with the setup script in README. Start with English and synthetic short speech; verify live transcript, Stop, second pass and timestamps. If absent or unavailable, confirm no silent fallback to cloud and audio-only mode is usable.
- [ ] Save transcript and process meeting. Verify the audio downloads disappear unless you selected keep temporary WAVs. Check original VTT, earlier live transcript, source labels, extraction, review and search.
- [ ] Review a suggested glossary term or create a manual annotation using a unique exact spoken excerpt. Confirm raw VTT remains unchanged and accepted annotation is not a verified technical claim.
- [ ] Restart WorkBrain and verify stored transcript, provenance and annotations persist; verify export schema 4.

The Linux execution environment has no physical Mac inputs or working Chromium binary, and no built TinyASR model/runtime. Automated tests cover the actual local HTTP/SQLite server, simulated audio lifecycle, worklet processing, worker protocol, source parsing, persistence and UI rendering. Real browser, Mac audio routing, upstream setup and ASR accuracy remain acceptance tasks.
