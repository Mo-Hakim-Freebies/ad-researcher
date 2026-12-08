# Ad Researcher

Collect a brand's public ads from the Meta Ad Library, have **Jev** (by TypeSafe) label every ad on seven
dimensions (format, hook, angle, offer, proof, objection, CTA), and see which patterns stay live the longest:
the creators row, the ad wall, the graph, the findings, the replay, briefs, Variations and a recording studio.

It runs on your own computer, at http://127.0.0.1:3777. Your batches, uploads and frames stay in the `data/`
folder beside the app. By Mo Hakim · MIT licensed.

It opens on a **demo batch** for "Northwind Coaching (demo brand)": a fictional brand with 36 made-up ads, generated
pictures and made-up Jev-style labels, so you can look around with no keys at all. It's clearly marked as a demo,
can't be changed, and steps aside once you collect or upload a batch of your own.

It ships with **two built-in examples**, switchable in the row of creators: the Northwind Coaching demo brand
(fictional, 36 made-up ads), which the app opens on, and **"Example: Alex Hormozi, public Meta ads"**: 250 real ads that were
running on 8 Dec 2026, collected from his public Meta Ad Library page and labelled by Jev, with the frames Jev saw. It's
shown as an example only, not an endorsement or affiliation. Both are read-only and step aside together once you have a
batch of your own (`npm run demo` keeps them shown).

## Quick start

You need [Node.js](https://nodejs.org) 20.9 or newer.

```bash
git clone https://github.com/Mo-Hakim-Freebies/ad-researcher.git
cd ad-researcher
npm ci              # install the packages, exactly as locked
npm run setup       # creates .env (from .env.example) and the data/ folder; never overwrites your .env
npm run doctor      # checks Node, FFmpeg, the port, and says which keys are set / not set (never their values)
npm start           # builds once, then serves http://127.0.0.1:3777  (Ctrl+C stops it)
```

No Git? Download the ZIP from https://www.officialmohakim.com/assets/ad-researcher/ad-researcher.zip, unzip it,
and run the same commands inside the `ad-researcher` folder.

Not technical? Paste the box in [CLAUDE_SETUP.md](CLAUDE_SETUP.md) into Claude and it sets everything up with you.

Open http://127.0.0.1:3777. To research real ads, open `.env` in a text editor, paste your keys after the `=`,
save, and restart (Ctrl+C, then `npm start`).

| Command | What it does |
| --- | --- |
| `npm run setup` | Creates `.env` from `.env.example` (only if there isn't one) and `data/` |
| `npm run doctor` | Plain-English check of this computer; `--offline` skips the network check |
| `npm start` | Builds once (again only when the code changes), serves on 127.0.0.1:3777; `PORT` in `.env` overrides |
| `npm run dev` | The development server, on the same address |
| `npm run demo` | Like `npm start`, with the demo batch always shown beside your own (and the built-in example too) |
| `npm run demo:generate` | Rebuilds the demo batch in `demo/` (it's committed: you don't need to) |
| `npm run build` | Builds without serving |
| `npm test` | The test suite (no network: every paid API is mocked) |
| `npm run typecheck` | TypeScript check |

**Keep the app running while a job runs.** Collecting, analysing and writing briefs happen in the background inside
the app. If you close it mid-job, the job carries on from its last saved ad within a minute of the next start.

## Keys

All keys go in `.env` (made by `npm run setup`). The app only ever learns whether a key is set; it never shows,
logs or sends a value anywhere but the provider it belongs to. A missing key is asked for in so many words:
*"Add APIFY_TOKEN to your .env file, then restart (Ctrl+C, then npm start)."*

| Key | What it's for | Where to get it |
| --- | --- | --- |
| `APIFY_TOKEN` | **Required to collect.** Finds a brand's page by name and collects its public Meta ads (running and stopped) through Apify | [console.apify.com](https://console.apify.com) › Settings › API & Integrations |
| `TYPESAFE_API_KEY` | **Required to analyse.** Jev by TypeSafe labels each ad, and reviews the briefs | [console.typesafe.ai](https://console.typesafe.ai) |
| `TRANSCRIPTION_PROVIDER` | Optional: `fireworks`, `groq` or `none`. Blank uses whichever speech key is set (Fireworks first) | |
| `FIREWORKS_API_KEY` | Optional: reads what's said in video ads (whisper-v3-turbo) | fireworks.ai |
| `GROQ_API_KEY` | Optional: reads what's said in video ads (whisper-large-v3-turbo) | console.groq.com |
| `ANTHROPIC_API_KEY` | Optional: Claude writes the briefs out in full (wins over `LLM_*`) | [platform.claude.com](https://platform.claude.com) |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Optional: any OpenAI-compatible chat API writes the briefs instead (blank base = Fireworks). With no writer, briefs are editable outlines | your provider |
| `JEV_MODEL` | Optional: which Jev model (blank = `jev-latest`) | |
| `ANALYSIS_PROVIDER` | Optional: only `jev` is supported (blank = `jev`) | |
| `APIFY_PAGE_SEARCH_ACTOR` | Optional: the Apify Actor that looks pages up by name, if the default ever stops working | |
| `ANALYSIS_CONCURRENCY` | Optional: ads analysed at once, 1 to 6 (blank = 4) | |
| `PORT` | Optional: the port (blank = 3777) | |

## Using it

1. **Collect from Meta**: search a brand the way you would in the Ad Library, pick its page (or paste an Ad Library
   link), choose how many ads (50 to 5,000) and whether you want running ads, stopped ones or both, then
   **Collect ads**. Already ran a collection in Apify? Load it by its run ID instead of paying again.
2. Or **Upload ads**: drop your own images and videos (PNG, JPEG, WebP, MP4, MOV; up to 50 files, 60 MB each), or a
   JSON file of ad records.
3. **Analyse**: Jev labels every ad. Pictures, the copy, and (with a speech key) what's said in videos are read; the
   same evidence is never paid for twice.
4. Read the batch: the creators row and the ad wall, the graph of how long each creative has run, the findings (the
   format, hook and offer that stay live longest), each ad's detail with its seven labels, and the replay (speed
   control, Space to pause, R or **Play again** to replay). Light and Dark change the look.
5. **Write briefs** for your own product, **Export** the batch as JSON, open **Variations** to pick how the batch
   plays, or the **Recording studio** for animated clips (C hides the controls for a screen recording).

The full guide is [docs/ad-researcher.md](docs/ad-researcher.md).

## Costs

You pay the providers directly, with your own keys. The app shows what each batch cost as they report it.

- **Apify, collecting:** about $0.75 per 1,000 ads. Each collection gets a spend cap of twice its estimate (never
  under $0.25 nor over $20): 500 ads is about $0.38 and stops at $0.75; 5,000 is about $3.75 and stops at $7.50.
- **Apify, finding a page by name:** under a cent a search.
- **Apify, fresh links** (for ads whose Meta links expired before they were analysed): the price of collecting the
  batch again.
- **Jev:** estimated from input tokens at $0.042 per million, images included. An estimate, not an invoice.
- **Optional:** transcription (Fireworks or Groq) and the brief writer are billed by those providers; Claude's
  briefs cost a few cents each.
- **The demo:** free. Nothing in it was billed.

## Privacy

- Everything the app keeps is on this computer: `data/db/*.json` (batches, ads, labels, briefs, the "don't pay
  twice" cache) and `data/storage/ad-researcher/` (uploads, prepared frames, thumbnails). Back it up, or delete it,
  like any folder.
- The app listens on 127.0.0.1 only: other computers on your network can't open it.
- There's no account, no sign-in and no telemetry. It calls out only to Apify (collecting), TypeSafe (Jev), and,
  if you set them up, your transcription provider and brief writer, each with its own key.
- Your keys stay in `.env`, which is never committed (see `.gitignore`) and never shown by the app or by
  `npm run doctor`.

## Troubleshooting

- **`npm run doctor` says something is ✗:** do what it says; it never prints a key.
- **Port 3777 is in use:** set `PORT=3778` in `.env`, restart, and open http://127.0.0.1:3778.
- **A key isn't picked up:** check it's on its own line, after the `=`, with no spaces or quotes, then restart.
- **Video ads use their preview picture instead of frames:** the bundled FFmpeg couldn't run; run `npm run setup`
  again, or reinstall with `npm ci`.
- **A job seems stuck:** keep the app open; a job that went quiet is started again within a minute.

## Tests

`npm test` runs the whole suite with no network: Apify, TypeSafe, Claude, Fireworks and Groq are all stood in for.
It covers the analysis pipeline, the local store (tables, lease, files), the demo batch and the built-in example, the frame and upload routes,
and the pages.

## License

MIT © Mo Hakim. See [LICENSE](LICENSE).
