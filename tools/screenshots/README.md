# Screenshots with seeded data

Runs the web app, the data service and the Expo phone app locally against a throwaway Postgres container. It seeds a realistic demo user and screenshots the main screens (web at 1440 px and 390 px, and the phone app), in dark or light mode. Use it to check UI work screen by screen.

```sh
T=tools/screenshots
# Postgres container fortuna-shots-pg (created if missing), migrations, data-service :4678, Next :3678, Expo :8678
$T/start.sh "$PWD"
# (Re)create user demo / fortuna-demo-1 and its data
node $T/seed.mjs "$PWD"
# One staged Citi statement for the import review
(cd services/data-service && DATABASE_URL='postgresql://financeuser:financepass@127.0.0.1:55678/personal_finance?schema=public' \
  npx tsx ../../tools/screenshots/stage.ts)
# Screenshots: SHOT_THEME=dark|light, --only web,phone,mobile, SHOT_PAGES=dashboard,review
SHOT_THEME=dark node $T/shoot.mjs out/
# Stop the servers; the container keeps running until you remove it
$T/stop.sh
```

- **Ports:** `PG_PORT`, `DS_PORT`, `WEB_PORT` and `EXPO_PORT` for start.sh; `--web` and `--expo` for shoot.mjs. Logs and PIDs go to `run/`, which git ignores.
- **Not running:** the parser service, so the Imports upload panel can't list parsers. Merchant logos, email ingest and SimplyGo are off too.
- **Seed data** (the same every run):
  - 5 accounts and 155 entries from Sep to Dec 2026, 11 of them still to review
  - an unknown card
  - a JPY purchase with an estimated SGD amount
  - two reimbursables
  - the Tokyo and Bali trips
  - one assistant rule waiting to be acknowledged
- **`next dev` side effects:** it rewrites `frontend/tsconfig.json` and writes `frontend/CLAUDE.md`. start.sh and stop.sh put both back.
- **Whole-screen shots:** `shoot.mjs` grows the viewport to fit in-page scrollers, so each shot shows the whole screen.
- **More screens:** add pages to `ALL_WEB_PAGES`, or steps to `mobileRun`.
