# Fortuna chat operations

Chat shares the web/mobile authentication boundary. The internal worker control port 4003 must not be published. Each Fortuna user has separate provider credentials and conversation ownership. Chat never uses the operator's Codex account.

## Configuration and first start

Set `CHAT_ENABLED=false` while applying the additive Prisma migration. Generate `CHAT_ENCRYPTION_KEY_V1` on the server using 32 cryptographically random bytes encoded as base64; put it in the mode-0600 deployment env file without printing it. Both data-service and chat-worker require the same key. The worker also needs the existing database, parser, internal service token, commit token secret, and statement storage settings. `CHAT_WORKER_CONCURRENCY` defaults to 2 (maximum 8). Each conversation has at most one reply queued or running, and each user at most 3 across conversations; replies beyond the worker's concurrency wait queued, and the chat shows them as queued. Messages (and returned reviews) sent while a conversation is replying wait in that conversation's queue (`chat_queued_messages`, at most 10) and start in order, server-side, when the reply before them finishes, fails or is stopped; the reply after an approval joins the same queue. Waiting messages don't count toward the cap of 3. Stop asks whether to keep or clear the queue. A user's Codex runs share one app-server process, one thread per run. `CHAT_CODEX_ROOT` is the private named volume `/data/chat-codex`.

The production data service and worker run as UID/GID 1000. Before updating an older root-run deployment, change ownership of its **statement directory only** to 1000:1000, preserving modes 0700 on directories and 0600 on statement files. Do not change Postgres ownership. For development, configure the data-service to run as the same UID and initialize the statement volume accordingly; otherwise its root-created statements cannot be read by the worker.

Back up Postgres and record current image tags and staged-draft statuses before deployment. Use the existing Compose project name (`-p fortuna` on the home server). Apply migrations through data-service, then start the worker. Check `/health` from inside the worker container: it requires a recent successful database probe. Enable `CHAT_ENABLED=true` on data-service and worker after these checks. No APK build is needed.

## Connect a provider

Open Settings → AI Connection on web, or the Settings header button → AI connection on mobile. Codex uses the pinned `@openai/codex@0.177.4` app-server with managed device login. Open the official sign-in link and enter the displayed code. A successful sign-in is not sufficient: Test connection must also find the connection's chosen model and reasoning effort (by default `gpt-6.2-sol` with `low`). OpenRouter uses the account's own API key; Save API key then Test connection checks the chosen model (by default `openai/gpt-6-luna-pro`) and tool support. No fallback model is selected.

### Model and reasoning effort

Each connection has its own model and effort (`chat_connections.model`/`effort`; NULL means the default: Codex `gpt-6.2-sol` (GPT-6.2-Sol) with `low`, the catalog's own default effort for it; before 20 Dec 2026 it was `gpt-6-luna` with `max`, OpenRouter `openai/gpt-6-luna-pro`). Change model lists the connected account's live catalog: for Codex, `model/list` from the app-server (visible models only, each with just the efforts in its `supportedReasoningEfforts`); for OpenRouter, `/api/v1/models` filtered to models that take tool calls, with no effort. Saving is refused for any model or effort the catalog doesn't offer. Ids are never guessed or hardcoded beyond the defaults, and the catalog depends on the Codex version: 0.155 didn't list `gpt-6.2-sol` at all.

Each run copies the model and effort onto `chat_runs.model`/`effort` when it starts (a queued message takes the setting when its run starts), and the provider runs with that copy. A changed setting applies to the next run, and a run that already started keeps its own. Before every Codex turn, and on Test connection, the run's model and effort are checked against the live catalog. If the account no longer offers them, the run fails with an error naming the model or effort and pointing to Settings → AI Connection. There is no fallback.

To compare models on real use, time completed runs per setting. The first text usually comes at the end of the run, after the tool calls:

```sql
SELECT r.model, r.effort, count(*) AS runs,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f.first_text - r.created_at)) AS median_first_text_s,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM f.last_event - r.created_at)) AS median_total_s,
  percentile_cont(0.5) WITHIN GROUP (ORDER BY f.tools) AS median_tool_calls
FROM chat_runs r CROSS JOIN LATERAL (
  SELECT min(e.created_at) FILTER (WHERE e.payload->>'type' = 'text_delta') AS first_text,
         max(e.created_at) AS last_event,
         count(*) FILTER (WHERE e.payload->>'type' = 'tool_call') AS tools
  FROM chat_run_events e WHERE e.run_id = r.id) f
WHERE r.status = 'completed' AND f.first_text IS NOT NULL
GROUP BY r.model, r.effort ORDER BY r.model, r.effort;
```

### Codex version

0.177.4 replaced 0.155.0-alpha.16.3 because the old version's catalog doesn't list the newer models. Since 0.177, `[tools] view_image` is ignored (it's `[features] view_image` now), and subagent tools are switched off with `[agents] enabled = false` (`[features] multi_agent` is deprecated). Both are set in the per-user `config.toml` (rewritten on every app-server start) and in each thread's config. The app-server methods Fortuna uses (`initialize`, `account/read`, `model/list`, `account/login/start` with `chatgptDeviceCode`, `account/login/cancel`, `account/logout`, `thread/start`, `turn/start`, `turn/interrupt`, `item/tool/call`, `item/agentMessage/delta`, `turn/completed`) behave the same on both versions. Before changing the pin, check that `codex app-server` with Fortuna's `config.toml` logs no "unrecognized configuration setting" or "deprecated" errors.

Credentials never enter message history. OpenRouter keys are AES-256-GCM encrypted with per-user authenticated context and a key version; only the last four characters are returned to the UI. Codex credentials are stored in per-user hashed directories in the private volume, with no host home/source mounts. Do not export that volume into unencrypted backups or logs. Provider traffic necessarily includes the conversation and statement content requested by that user.

## Gmail for PayLah emails

Settings → AI → Gmail for PayLah emails (mobile: AI connection) takes a Gmail address and a Google app password, signs in once over IMAP (`imap.gmail.com:993`, TLS) to check them, and stores the password sealed with `CHAT_ENCRYPTION_KEY_V1` under its own purpose (`gmail-imap`), so it can't be opened as an OpenRouter key. It is never returned to a client or logged (imapflow logging is off). Disconnect deletes the row.

The chat's `search_paylah_emails` opens `[Gmail]/All Mail` with EXAMINE (read-only), searches only `FROM paylah.alert@dbs.com` with subject `Transaction Alerts`, drops lookalike senders, and returns parsed fields only (ref, kind, SGT date/time, amount, counterparty, message id), at most 300 per call. It never sets flags, moves, deletes or sends mail. The matching rules are `get_paylah_email_guide` (`src/modules/imports/paylah-emails.ts`), shared with finance-mcp through `GET /api/agent/paylah-email-guide`; rows are edited with `update_staged_rows`, which can only change description, label, category and metadata, and nothing is committed. The chat worker and data-service both need outbound access to `imap.gmail.com:993`.

## Recovery, rotation, and rollback

Jobs use renewable leases and durable tool outcomes. A crashed worker's expired lease can be reclaimed up to three times. A completed write is not blindly replayed. An unresolved interrupted tool write asks the user to inspect saved drafts/actions. Human approvals lock owned proposals and relevant records, compare the preview state, and apply at most once. Stale proposals can be refreshed and require another confirmation. Final decisions queue a continuation, reconciled idempotently when a decision request is retried.

Disconnect cancels that provider's active work and erases its credentials. Stop preserves saved transactions and staged imports. Deleting a conversation does not delete finance records. Financial edits and commits continue to use existing fixed rules, validation, duplicate checks, and reimbursement services. Reimbursement portions directed toward staged transactions follow the existing unallocated-reimbursement behavior.

Re-staging an open import with its parser's current version (`restage_draft`) and discarding imports (`discard_draft`) are approval cards too. Re-staging parses the statement again when the card is made and again on approval, and goes stale if the result differs; rows that still match by date, amounts and description keep their id, so their reimbursement links stay, and keep their label, category, edited description and added metadata. Every uploaded statement file is kept until the user deletes it from the Statements list (Import history), so a parser workspace is made directly from any of the user's statement IDs (`parser_step` `workspace`), holding exactly those statements. Approval of tested parser source and activation/rollback require separate approvals. The existing no-network parser sandbox executes generated code; Codex has no shell/environment tools.

Trip spending spreadsheets (.xlsx, .xls, CSV) are read in the data service with SheetJS (no formulas evaluated, no macros, at most 10 MB, 20 sheets, 2,000 rows per sheet and 60 columns, cell text cut to 500 characters; an .xlsx whose zip unpacks past 80 MB is refused before parsing). Staging a sheet's cash rows creates a trip import like any other; creating a trip, linking ledger transactions, recording fundings, applying splits and settling a duplicate are approval cards (`create_trip`, `trip_links`, `trip_fundings`, `trip_splits`, `resolve_duplicate`). The same cards made by another assistant through the agent API (finance-mcp: `/api/agent/trips/proposals`, `/api/agent/ledger/duplicates/proposals`) land in the conversation "Assistant proposals" under runs with provider `agent-api`; deciding them never queues a Fortuna reply.

Treat the encryption key and credential volume as secrets. To rotate V1 without implementing a V2 decryptor, first disable chat, disconnect all OpenRouter connections, generate a new key, restart both services, and have users reconnect. Never replace the key while expecting existing ciphertext to remain usable. Back up the key separately in encrypted secret storage if preserving encrypted connection rows in database backups.

Rollback by setting chat disabled and restoring prior service images. Keep the new chat tables; do not roll back the database by dropping tables or restore an old backup over new financial records. If the previous data-service runs as root it can still read the UID-1000 statement files. Keep the same Postgres and statement mounts and Compose project name.

## Verification limits

Protocol/unit/integration tests use synthetic records in a disposable database. Provider mocks do not establish live provider compatibility. Complete a synthetic tool-use conversation after connecting each real provider before considering it verified. Test native file picking, keyboard avoidance, device sign-in links, and background/resume in Expo Go on a physical phone; browser checks cover only the web runtime.

Repayments from a screenshot (`record_repayments`) are one tool call: the model passes every incoming payment it reads (date, sender, amount, unreadable rows flagged), and Fortuna matches each to an open reimbursable share (the person the sender names, at most what they have left, dated on or after the expense, To review expenses included) and checks the account (PayLah by default) for entries already logged. When every row is certain it records them at once, with no approval: reviewed Reimbursement entries labelled with the person, linked to the expense, unconfirmed until a statement shows them; the reply's card has one Undo (`POST /api/chat/repayments/:batchId/undo`), which deletes them and their links and marks the card undone. Any doubt makes one approval card for the whole batch (kind `record_repayments`); its choices per row come back with the approval as `edits` (only this kind takes them), and deciding it queues no assistant reply. Batches are audit events (`record_repayments`, target `repayment_batch`; `record_repayment` per entry; actor `chat` with the run id, or `user` when confirmed on the card). finance-mcp offers the same through `/api/agent/reimbursables/repayments`.

What others owe (`tools/reimbursement-tools.ts`, `tools/reimbursement-actions.ts`) takes three tools, since every definition is sent on every turn; finance-mcp has the same abilities as one tool each. All rules stay in `modules/reimbursements`.

- `get_reimbursements` (read only): per person what they owe, have repaid and have left; with `person`, their open items, their repayments with unused money (also those whose rest was given a category) and expenses naming them that aren't marked; `view: "matches"` lists proposed matches for money in. `find_transactions` and `show_component` transaction_list take `reimbursement` (`not_marked`, `open`, `partly_repaid`, `repaid`, `resolved`) and `owedBy`, and their rows carry that state.
- `propose_reimbursable` (kind `mark_reimbursable`): marks up to 500 saved expenses as owed (in full, an amount, or shares), changes who owes them, or unmarks them, on one card. Rows with a linked repayment, resolved rows and rows already owed by someone else or for another amount are listed as skipped with the reason, unless the call says `includeRepaid` or `changeExisting`; the card then shows what each was. The card also names earlier repayments with unused money that may already cover some rows. The proposal stores the exact ids, so approving never picks up rows added since.
- `propose_repayment_change` (kind `change_repayments`): up to 50 changes on one card: link (Fortuna's match or given amounts), not a repayment, later, paid back, unlink, the rest's category, resolve, reopen, undo a recorded batch. Its preview runs the changes in a transaction that is rolled back.

Approving either re-reads the entries under a lock; if their amounts, people, links or state differ from the card's, the proposal becomes `stale` and nothing is written.
