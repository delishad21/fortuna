# UI dev workspace

Johan's own checkout for UI tweaks with hot reload. It runs on the Zenbook, and you open it from your PC over Tailscale.

| | |
|---|---|
| VS Code host | Remote-SSH to `zenbook` (Tailscale `100.118.118.42`, user `delishad21`) |
| Folder | `~/Projects/fortuna-ui` (branch `ui-dev`) |
| Web app | http://100.118.118.42:5300 (or http://zenbook:5300 with MagicDNS) |
| Database | `127.0.0.1:5310` on the Zenbook only (the password is in `.ui-dev/stack.conf`) |

This worktree sits outside devbot's `~/Projects/.worktrees`, so devbot never cleans it up or ships from it.

## Start, stop and reset

Run these from `~/Projects/fortuna-ui` in VS Code's terminal:

```sh
scripts/ui-dev.sh up        # build and start; the first start seeds the demo data
scripts/ui-dev.sh status    # containers, URLs and the sign-in
scripts/ui-dev.sh down      # stop it (the data is kept)
scripts/ui-dev.sh reset     # wipe the dev database and start again, freshly seeded
scripts/ui-dev.sh seed      # replace the staged imports and the entries to review
scripts/ui-dev.sh restore ~/fortuna-snapshot.dump   # load a real-data snapshot (pg_dump -Fc)
scripts/ui-dev.sh logs frontend                     # follow a service's logs
scripts/ui-dev.sh expo      # optional: Expo for the phone app, against this stack
```

The stack is its own compose project, `fortuna-ui`, with its own containers, network and Postgres volume. It can't touch prod or devbot's previews. The mail, SimplyGo and logo background jobs are off, and chat is off.

## Signing in

Username `johan`. `scripts/ui-dev.sh status` prints the dev password. It was generated on the first `up` and is stored in the git-ignored `.ui-dev/stack.conf`. To choose your own, run `scripts/ui-dev.sh password`, which asks for it at a hidden prompt. Every secret in `.ui-dev/stack.conf` is a dev-only random value. None of them is a prod secret.

## Hot reload

`frontend/src`, `frontend/shared` and `frontend/public` are mounted into the Next.js dev server. Save a file and the open page updates in about a second. The data service runs `tsx watch` on `services/data-service`, so it restarts on save.

Some changes need `scripts/ui-dev.sh up` again (a rebuild):
- `package.json` (new dependencies)
- `frontend/tsconfig.json`
- the Dockerfiles

## The data

- **Seeded** (`services/data-service/prisma/seed-ui-dev.ts`):
  - five accounts and four cards
  - about four months of ledger
  - merchant logos fetched from the merchants' own sites
  - four staged statements with every row state: needs a label, duplicate (shown when you validate), suggested by history, AI proposals (pending, accepted, rejected), edited, deselected, transfers, foreign currency, a parser warning and logged entries to reconcile
  - entries to review covering every review reason, including "Looks like a repayment"
- **Real data:** a separate ops job makes a snapshot of the prod database (`pg_dump -Fc`). Then:
  1. Copy the file to the Zenbook.
  2. Run `scripts/ui-dev.sh restore <file>`.

  The restore replaces this dev database only, never prod. It then:
  - runs the migrations;
  - removes sign-in sessions, API tokens and the mail, SimplyGo and chat connections;
  - sets the dev password on your user, renamed to `johan`, so you can sign in. The snapshot's password is blank, and the restore stops with an error if the dev password didn't get set;
  - fetches again any logos whose files aren't in the snapshot;
  - adds the seeded staged imports and review entries on top, on your own accounts.

The snapshot has no mail, chat or SimplyGo connections. If you need one in dev, connect it again in the dev app.

`seed` only replaces what it made before. It finds its staged drafts by their parserVersion `ui-dev-seed` and its entries by an externalId starting with `uidev:`. Your own data stays as it is.

## Task previews and workspaces

devbot runs the same stack (`docker-compose.ui-dev.yml`) as Fortuna's task preview. The preview has its own compose project (`prev-<task>`), its own containers and volumes, and a free port. It doesn't use `.ui-dev/stack.conf`. Instead, the compose file's fixed, public dev fallbacks apply. After the preview is up, devbot runs `scripts/ui-dev.sh seed` once in a hands-on workspace or takeover. The script sees devbot's `COMPOSE_PROJECT_NAME` and `COMPOSE_FILE` and seeds that stack. Sign in as `johan` with password `fortuna-preview`. In a preview, the script only runs `seed`, `status` and `logs`.

## Claude Code

Open the folder in VS Code over Remote-SSH and use the Claude Code extension there. Sessions you start yourself use your normal `~/.claude` settings. devbot's guard hooks only apply to the runs devbot starts.

## Getting changes into main

Commit on `ui-dev` as you go, but don't push or merge it yourself. When you're happy with it, ask in the Atelier thread. A devbot task then brings `ui-dev` into main, runs the checks and ships it the usual way. To pick up newer work from main, run `git merge main` on `ui-dev`.
