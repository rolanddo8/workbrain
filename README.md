# WorkBrain

A local-first second brain for software engineering. WorkBrain turns meeting transcripts into searchable knowledge, using a personal glossary to resolve team and system acronyms. Original transcripts remain available beside the extracted information.

## Quick start

**Requirements:** Node.js 22.13 or newer (includes the built-in SQLite module). No API key or package installation is required.

From this folder, run:

```sh
node server.mjs
```

Open **http://127.0.0.1:8787** in your browser. Stop the server with Ctrl+C. On Windows, you can also double-click `start-workbrain.cmd` to start the server and open your browser. Node.js 22.13+ must already be installed.

To run on a different port:

```sh
# macOS / Linux
PORT=8788 node server.mjs
```

```powershell
# Windows PowerShell
$env:PORT = "8788"
node server.mjs
```

The application writes SQLite data locally (default: `data/workbrain.sqlite`). Use the `DATA_DIR` environment variable to choose a different storage directory. Back up that directory while the server is stopped, or use the in-app JSON export to retain a portable copy of knowledge and original transcripts.

## Typical workflow

1. Open **Glossary** and add the names, aliases and descriptions of the systems or teams you work with. Include common speech-to-text errors as aliases only when you are sure they refer to the same entity.
2. Open **Meetings**, paste a transcript or import a UTF-8 TXT/VTT/SRT file, give it a title and date and confirm authorization. Save it to extract a summary and identify known entities, decisions and action items.
3. Review every extracted claim against its original transcript. A proposal is not proof that a change was implemented. The entity glossary is editable.
4. Open **Ask** and search with a keyword or question, for example "BOS idempotency". Review the referenced extracts before acting.
5. Export a backup in Settings. Reprocess an existing meeting after improving the glossary if needed.

### Synthetic transcript for trying the app

The following is fabricated, and should not be treated as real workplace knowledge.

```text
Alex: We reviewed BOS and its retry behavior in the test environment.
Morgan: We decided to document the retry policy before rollout.
Alex: I will add a test for duplicate requests tomorrow.
Morgan: The rollout date is still unknown.
```

Add **BOS — Booking Orchestration System** as an entity if it is not already present, then import the transcript. Ask for "BOS retry policy" and inspect the source.

## Human review and temporal context (v0.2)

Open Knowledge, Decisions, Actions, or a meeting, then choose **Review**. Inspect the exact source excerpt and mark the claim verified, rejected or unreviewed. Human review is separate from the extracted decision/action status; verifying that a proposal was stated does not mean the proposal was implemented. You can add an effective date range, review note and a link to a conflicting, duplicate or superseded claim. A verified superseding claim needs an effective start date. Review history and unchanged claim IDs survive reprocessing and restart; claims no longer extracted are archived in the export.

In Ask, select **Verified only** to exclude raw and unreviewed excerpts and limit results to active verified claims. Choose **As of** to search evidence available from meetings on or before that date and apply the effective date range. When Verified only is off, raw source may still contain statements rejected or superseded during review; treat it as historical evidence, not current truth.

## What this version does (and does not do)

- Local SQLite persistence, a glossary of entities and aliases, meeting ingestion, extracted knowledge and searchable source context.
- Local, deterministic heuristic extraction and keyword retrieval are the default. They work offline, with no AI network calls.
- No cloud generative chat, live Jira/Git/Teams integration, persistent vector database, permission integration, automated approval of technical decisions or code changes. Local audio capture and optional speech recognition are described below.
- By default, natural-language answers are limited to retrieving and assembling local evidence. Extraction and relevance ranking can miss context or misinterpret language. Always verify the original transcript.
- A correction to a glossary alias is not a correction to an original transcript. The raw transcript is source evidence.

## Optional local AI with Ollama

For generated meeting summaries and grounded answers or brainstorming, install and run Ollama separately and ensure your chosen model is installed locally. WorkBrain does not install or download models for you. Configure the model name exactly as it appears in your Ollama installation before starting WorkBrain:

```sh
# macOS / Linux
OLLAMA_MODEL="your-installed-model" npm start
```

```powershell
# Windows PowerShell
$env:OLLAMA_MODEL = "your-installed-model"
npm start
```

The application contacts only the loopback Ollama endpoint at `127.0.0.1:11434`. It sends meeting text for summaries and retrieved evidence for answers. The initial decision, action, and glossary extraction remains heuristic. Mentions, source extracts and original transcripts are retained for verification. When the local model is unavailable or returns no usable response, the application falls back to heuristic extraction and evidence retrieval. The status screen distinguishes configuration from actual processing mode.

Model downloads require a separate network connection and available disk/compute resources. Make sure both your organization and the specific local model deployment are approved for sensitive workplace content. Generated answers can still be inaccurate even when based on sources.

## Hybrid retrieval (v0.3)

Keyword and glossary matching remain available with no model installed. For additional semantic similarity, opt in to an **already installed, company-approved, local-only** Ollama embedding model. Disable Ollama cloud features (for example, configure `OLLAMA_NO_CLOUD=1` for the Ollama service and restart it), and check that the selected model is local before importing sensitive material. WorkBrain never downloads a model.

```sh
OLLAMA_EMBED_MODEL="your-installed-embedding-model" npm start
```

Embedding retrieval is independent of `OLLAMA_MODEL` (the optional chat model). Exact terms retain their ranking weight; semantically similar candidate excerpts can also be returned. The Ask page reports which mode actually ran. Use **Keyword only** to skip embedding requests. Verified-only and as-of filters apply before either ranking method.

The local embedding endpoint receives only the query and bounded candidate excerpts; no external URL is configurable. Search considers up to 192 candidate excerpts per request, prioritizing lexical matches, then recent evidence, and reports limited coverage when more candidates exist. Document vectors are cached only in memory, cleared on mutations/restart, and never exported. An unavailable or invalid model falls back to keyword search. The similarity threshold is an initial heuristic, not a validated accuracy metric; relevance varies by model. The automated tests use synthetic embedding vectors, not a downloaded production model.

## Structured local AI (v0.4)

Set `OLLAMA_MODEL` to an already installed, approved local chat model. A model summary is separate from the deterministic summary; each generated point contains an exact source quotation and offsets. **AI summaries remain unverified.** Ask answers are classified as recorded evidence, inference, suggestion, or open question. Evidence and inference require a source number and a matching exact quote, and the interface shows the checked citations. This validates quotation presence and output shape, not factual entailment or the absence of prompt injection. The app does not execute model output.

Select **No AI generation** in Ask to retrieve evidence without invoking the chat model. Keyword-only additionally avoids embedding calls. Invalid, unavailable, or unsupported model responses use the deterministic fallback. Set `OLLAMA_STORE_SUMMARY=0` to disable generation and storage of new AI summaries; reprocess existing meetings to remove previously stored AI summaries. Answers are not persisted by WorkBrain. Older free-form summaries are kept separately as unverified legacy material until reprocessed; they are not used as citation evidence.

Ollama's own logs, model configuration and retention are outside WorkBrain's control. Disable its cloud features, use a trusted local model, and test with synthetic sources before any authorized workplace use.

## Developer workflow / MCP (v0.5)

WorkBrain can supply context to a local, explicitly approved MCP client such as your editor. It exposes **one read-only tool**, `search_work_context`. It does not change code, update tickets, invoke models, fetch external references or export the database. Verified current claims are the default; raw/unreviewed excerpts require explicit opt-in on both the server and client.

On macOS/Linux, generate a private token and start the HTTP server from the repository:

```sh
export WORKBRAIN_CONTEXT_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
npm start
```

The variable must remain private. For subsequent launches, reuse it through an approved local secret store or generate a replacement and update the client. Do not place secrets in a versioned config. Configure the approved client to launch Node directly (not `npm run`, which may write non-protocol output to stdout):

```json
{
  "mcpServers": {
    "workbrain": {
      "command": "node",
      "args": ["/absolute/path/to/workbrain/mcp.mjs"],
      "env": {
        "WORKBRAIN_CONTEXT_TOKEN": "<same-private-token>",
        "WORKBRAIN_CONTEXT_PORT": "8787"
      }
    }
  }
}
```

Use the equivalent MCP configuration for your editor if its schema differs. The app supports legacy initialize and modern discovery/stdio requests; the automated tests include a real local subprocess/HTTP round trip, not a live editor connection. A client may send returned text to its own model or provider. **Only connect a client/provider approved by your employer.** The token protects the developer routes, not the trusted-device UI or SQLite file.

The token-required `POST /api/context/search` route provides the same evidence; `GET /api/context/audit` lists up to 100 recent metadata events. The audit retains at most 500 events (time, operation, outcome and count), not queries, source text or tokens. The developer API is disabled if no valid token is configured. Set `WORKBRAIN_ALLOW_UNREVIEWED=1` on both processes only if unreviewed historical retrieval is authorized; the search argument must also set `verifiedOnly:false`.

Open a meeting and select **Add reference** to store a manually confirmed GitHub issue/PR (`owner/repo#123`), commit (`owner/repo@SHA`) or Jira issue (`PROJECT-123`). They are returned with related evidence, and GitHub link destinations are derived from validated identifiers. Reference metadata is user-entered, not verified through GitHub/Jira; live synchronization would require approved credentials and access, and is not enabled.

## Meeting workflow (v0.6)

Paste an authorized transcript or select an existing local UTF-8 TXT, WebVTT or SRT file. WorkBrain reads it locally, retains the decoded original text (including line endings from a file), records the format and filename, and requires the user to confirm authorization before storing or processing it. This confirmation records the user's attestation; it does not prove that all participants or the employer gave permission. Existing imports without recorded consent remain viewable/exportable locally but are excluded from Ask, developer retrieval and reprocessing until explicitly confirmed in the meeting.

For recognized timestamped cue lines and speaker labels, derived evidence shows the source speaker and time range where available. Speaker identities are not authenticated, and missing timing or attribution is not inferred. Overlapping or malformed captions may need manual review. Raw text remains intact, including caption metadata; file bytes other than the decoded UTF-8 text are not retained.

In Actions or the meeting detail, select **Track action** to set an independent status (untracked, open, in progress, done or cancelled), owner, due date and note. Tracking revisions persist independently of extracted action status and human review. Open tracked tasks with a due date today or earlier appear as due/overdue in the local dashboard. No background recording, automatic transcription or external push notifications occur. Use an approved transcription tool to obtain source text and import it with permission.

## Data safety

Use synthetic or explicitly authorized information. Confirm your employer's rules for recording and storing conversation transcripts, confidential code and internal system information. Do not paste secrets, access tokens, personal customer information or security-sensitive material. A local database is not automatically encrypted or access-controlled; restrict access to the host and storage directory. This single-user MVP is intended for loopback use, not exposure to a shared network or the internet.

JSON exports contain original source text. Store them with the same care as the database, and do not commit either to a repo.

## Tests

From the project folder:

```sh
npm test
```

The tests expect a supported Node.js version and use synthetic transcripts only. API integration tests start a separate temporary local server and remove their temporary data when done.

For a manual end-to-end check on your own device, see [Acceptance testing](docs/testing.md). See [Development progress](docs/progress.md) for milestone status.

See [Architecture](docs/architecture.md) for more about the data flow and extension roadmap. See [AGENTS.md](AGENTS.md) for project conventions.

## Meeting Recorder (v0.7)

Open **Record meeting** from the workspace. First confirm authorization, then allow audio input access and select BlackHole for system audio and optionally a separate microphone. The 5-second input test shows levels and retains no audio. On macOS, create a Multi-Output Device in Audio MIDI Setup containing your headphones and BlackHole, enable appropriate drift correction and select it as sound output. Keep headphones on to avoid feedback. See [BlackHole setup](https://github.com/ExistentialAudio/BlackHole/wiki/Getting-Started:-Creating-a-Multi-Output-Device).

Recorder captures 16 kHz mono PCM separately for each selected device, using AudioWorklet without playback. Audio is held in browser memory for up to 60 minutes, can be downloaded as WAV or discarded, and is not uploaded or stored by the server. Closing/reloading the tab loses unsaved recording. The browser must support microphone permission and AudioWorklet on localhost. No device permission is requested before explicit consent. BlackHole can capture unrelated system audio; avoid notifications and other audio sources during authorized recording. Device permission and real Mac audio routing require user acceptance testing.

For transcription, use the local TinyASR setup below or record audio only.


## Local TinyASR speech recognition (v0.8)

The recorder supports Telegram's [TinyASR](https://huggingface.co/TelegramMessenger/TinyASR) via the upstream [WebAssembly C API](https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84). It runs in separate browser workers for the two audio sources, not a Telegram service. English and Vietnamese are selectable; each recording uses one language, not automatic code switching.

On an approved Mac with Git, curl, Rust/Cargo/rustup and a compatible build toolchain installed, run the explicit setup script from the repository. It builds single-thread SIMD WASM from the pinned upstream commit and downloads the pinned official model pack and VAD file (no meeting data is sent). The assets are ignored by Git. Install the language you want; running again for the other language keeps both packs.

```sh
bash scripts/setup-tinyasr.sh en
# optional Vietnamese pack
bash scripts/setup-tinyasr.sh vi
npm start
```

Alternatively manually place a compatible upstream `tinyasr.wasm`, `silero_vad.onnx.gz`, and `en-ru-uk.tzf.gz` or `vi.tzf.gz` in `data/models/tinyasr/` (or your custom DATA_DIR). Review upstream licensing and organization approval before installing. No runtime network or automatic model download takes place. The server serves only the four allowlisted asset filenames.

In Record meeting, choose TinyASR and language. The app loads the local model before opening inputs; missing assets fail visibly. Start recording, see provisional live text, Stop to finalize, then optionally run the full-context second pass over the retained audio. Download a timestamped VTT and/or each WAV. Both tracks use approximate recording-relative timestamps and source labels, not individual speaker identification. Browser memory is bounded by the recording time and streaming backlog. Record audio only is available if the model cannot be installed. Live transcription errors retain audio and allow retry using the second pass.

Actual model inference, the setup script's external downloads/build, and real macOS audio routing were not exercised in the Linux test environment. Automated tests verify the worker protocol with fixtures, local HTTP asset paths, timestamp conversion, and fallback controls. Test with synthetic speech before real use. No ASR accuracy or real-device performance is guaranteed.


## Recorded meeting processing (v0.9)

After recording, inspect the final transcript (or run the optional second pass). Enter a meeting title and select **Save transcript & process meeting**. WorkBrain stores the selected pass as immutable original VTT, the optional earlier live transcript separately (not indexed), the ASR provider/language/pass, duration, source labels and your authorization attestation. It then runs the existing extraction and optional local Ollama summary pipeline. By default it discards temporary audio from the recorder after successful save; opt in to keep it in the tab for manual WAV download. No audio file is sent to the backend. Failed transcription/save retains the audio for retry or export.

In meeting detail, review glossary term annotations. A small contextual rule set suggests common speech errors (e.g. a fictional demo might render BOS as "boss"). You can also enter a unique exact spoken excerpt and select an existing glossary entity. Accept/reject annotations separately from technical-claim review. Accepted terms enhance normal search as labelled term annotations, not verified technical claims or rewritten source. A correction can be wrong; review the original audio if retained. Individual remote speakers are not identified; only system audio versus microphone is distinguished. Capture consent is self-attested, not a substitute for workplace approval.

JSON export is now schema 4, adding recording metadata and term annotations; it remains sensitive because it contains raw transcripts, including saved earlier ASR passes.


## One-command Mac acceptance test

After pulling the repository and optionally installing the English TinyASR model, run:

```sh
npm run test:mac
```

This runs the full regression suite, checks BlackHole installation via macOS system audio metadata, checks the local English ASR files, and (when Chrome or Edge is installed) opens a **temporary headless browser profile** with a fake microphone. It checks the recorder UI and discard controls, then uses a macOS-generated synthetic English speech fixture to exercise actual TinyASR WASM streaming and second-pass inference and import into a temporary SQLite database. No actual microphone or meeting audio is recorded; the real WorkBrain database is not opened. It does not install software or models, use Ollama, or send actual work content anywhere. An approved Chrome-compatible browser path can be supplied with `WORKBRAIN_TEST_CHROME`.

A local PASS/FAIL/SKIP JSON report is written to `data/test-reports/`; inspect before sharing. A FAIL exits nonzero; SKIP means the check was not performed (not a pass). Hardware routing still needs one brief manual check: open the recorder, confirm recording authorization, choose BlackHole and microphone, run the five-second input test, and verify both levels with known speech. The test is not an ASR accuracy benchmark or a complete macOS compatibility certification.
