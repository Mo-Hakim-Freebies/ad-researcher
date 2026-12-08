# Ad Researcher: a guide to the local app

Ad Researcher is competitor ad research that runs on your own computer. It
collects a brand's public Meta ads, labels each one, and shows which patterns
stay live the longest. Written by Mo Hakim.

It is a single-user app: there's no sign-in, no team, no workspaces and no
permissions to set. Whoever opens it on this computer is its one user.

- Everything it keeps stays in the `data/` folder beside the app (see *What's
  stored*).
- Nothing leaves the computer except the calls it makes to Apify (collecting),
  TypeSafe (Jev's labels), and, if you set them up, the transcription provider
  and the brief writer.

## Getting started

You need Node.js 20.9 or newer.

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the app's packages, exactly as locked |
| `npm run setup` | Creates your `.env` from `.env.example`, and the `data/` folder |
| `npm run doctor` | Checks this computer can run the app: Node, the packages, `data/`, the port, which keys are set (never their values) and whether each service answers (`--offline` skips that) |
| `npm start` | Builds the app once, then serves it at http://127.0.0.1:3777 (set `PORT` to use another port) |
| `npm run demo` | Starts the app with the demo batch (and the built-in example) always shown (see *The demo batch*) |
| `npm run demo:generate` | Makes the demo batch again: its fictional ads, generated pictures and made-up labels |
| `npm test` | Runs the test suite |
| `npm run typecheck` | Checks the TypeScript |

Open http://127.0.0.1:3777 and you're on the research page. **Keep the app
running while a job runs** (a collection, an analysis, briefs): the work is
done inside it. Stop it with Ctrl+C.

## The keys

Keys go in the `.env` file at the app's root (made by `npm run setup`). Edit
it, then restart the app (Ctrl+C, then `npm start`). The page never shows a
value. With every key set it says nothing about keys at all. When one is
missing:

- a notice at the top names the required keys still to add;
- the optional ones are mentioned while you collect, upload or open a batch;
- the panel that needs the key says
  `Add <NAME> to your .env file, then restart (Ctrl+C, then npm start).`

`npm run doctor` lists which keys are set and which are missing.

| Env var | Needed for | Required? |
| --- | --- | --- |
| `TYPESAFE_API_KEY` | Jev labels (analysis) and the brief review | Required to analyse |
| `APIFY_TOKEN` | Finding a brand's page by name, and collecting its public Meta ads, through Apify | Required to collect |
| `APIFY_PAGE_SEARCH_ACTOR` | Which Apify Actor looks pages up by name, if the default stops working (see below) | Optional |
| `JEV_MODEL` | Which Jev model to ask | Optional, default `jev-latest` |
| `ANALYSIS_PROVIDER` | The analysis provider. Only `jev` is supported | Optional, default `jev` |
| `TRANSCRIPTION_PROVIDER` | Speech in videos: `fireworks`, `groq` or `none` | Optional. Unset, it uses whichever speech key is set (Fireworks first) |
| `FIREWORKS_API_KEY` | Speech, when the provider is `fireworks` (whisper-v3-turbo) | Optional |
| `GROQ_API_KEY` | Speech, when the provider is `groq` (whisper-large-v3-turbo) | Optional |
| `ANTHROPIC_API_KEY` | Claude Opus 5.5 writes the briefs | Optional. Takes precedence over the `LLM_*` writer |
| `LLM_BASE_URL` | An OpenAI-compatible chat API for written briefs (HTTPS), when `ANTHROPIC_API_KEY` isn't set | Optional, default `https://api.fireworks.ai/inference/v1` |
| `LLM_API_KEY`, `LLM_MODEL` | That writer's key and model. With no writer at all, briefs are editable outlines | Optional |
| `ANALYSIS_CONCURRENCY` | Ads classified at once, 1 to 6 | Optional, default 4 |
| `PORT` | The port the app serves on | Optional, default 3777 |

**Claude writes the best briefs.** With `ANTHROPIC_API_KEY` set, Claude Opus
5.5 writes them, whatever the `LLM_*` keys say. Create the key in the Claude
Console (platform.claude.com/settings/keys) and set it to never expire.

**One Groq key can cover speech and briefs.** `GROQ_API_KEY` on its own turns
speech on. To have Groq write the briefs too (when `ANTHROPIC_API_KEY` isn't
set), set:

- `LLM_BASE_URL` to `https://api.groq.com/openai/v1`;
- `LLM_API_KEY` to the same key as `GROQ_API_KEY`;
- `LLM_MODEL` to a Groq chat model, such as `llama-3.3-70b-versatile`.

Any other OpenAI-compatible chat API works the same way, as long as the model
supports JSON mode.

## Using it

Ads live in **batches**: one collection from Meta, or one set of uploads. Each
batch is shown as the **creator** it belongs to, in a row across the top: a
round picture with the name under it. The row scrolls sideways, and the arrows
at its ends show only when there's more to see. Click a creator to open their
batch; the open one has the lime ring.

- **A batch is always open.** With no batch named in the address (or one that
  isn't there any more), the page goes to the newest one, at that batch's own
  address, so a refresh comes back to the batch that was being read. After a
  delete it opens the newest batch that's left.
  - A collection that failed or came back empty isn't where the page keeps
    opening: the newest batch without that is preferred. The failed one stays
    in the row, a click away, and opens when it's asked for. The row says
    which one it is, in small type under the name: **no running ads** when
    Meta has nothing running for it, **collection error** for anything else.
- **Before you have any of your own,** the demo batch is open (see *The demo
  batch*), and the page says how to start: **Collect from Meta** or **Upload
  ads**.

- **The name** is the batch's name without the date it was saved with
  ("Acme Fitness · 2026-11-12" reads "Acme Fitness").
- **The picture** is the profile picture of the Facebook page the batch was
  collected from: the one the Ad Library shows, from the same public address
  the page search uses. It is not fetched from Instagram.
  - Until it loads, and whenever there's none, the circle shows the name's
    initial. Batches collected by keyword, from a pasted link without a page
    id, or from uploads have no page behind them.
- **Two batches of one creator** each show their day under the name, to tell
  them apart. Otherwise the day is on the batch's card.
- An ochre dot on the picture means a job is running on that batch.
- The row holds the 60 newest batches, plus the open one if it's older.
- Nothing new is saved for any of this: the name and the page come from the
  batch as it was collected (`creatorOf()` in `src/lib/ad-researcher/pages.ts`).

**No sample data, with one exception.** Everything on the page is a batch's
own: its ads, their labels, the figures and the briefs. Nothing is made up for
a batch of yours. The one exception is the built-in demo batch, below, which is
marked as a demo everywhere it shows. (The built-in example of Alex Hormozi's
public Meta ads, below it, is real collected data, marked as an example.)

### The demo batch

The app comes with one demo batch, **Northwind Coaching (demo brand)**: 36
fictional ads with generated pictures and made-up, Jev-style labels, so you can
see every panel working before you spend anything.

- **It's shown while you have no batches of your own,** and always when the
  app is started with `npm run demo`.
- **It's marked as a demo** wherever it shows. Nothing in it was collected from
  Meta, labelled by Jev or billed by anyone.
- **It can't be changed.** Analyse, briefs, delete and anything else that would
  change it are refused, with a sentence that says so.
- **It steps aside by itself** once you collect or upload a batch of your own.
- It lives in the `demo/` folder, apart from your `data/`. `npm run
  demo:generate` makes it again.

### The built-in examples

The app ships with **two built-in examples**, switchable in the row of
creators like any two batches (`/admin/ad-researcher?run=<id>`):

- **Northwind Coaching (demo brand)**: the demo batch above. Fictional, 36
  made-up ads. The app opens on it.
- **Example: Alex Hormozi, public Meta ads**: 250 real ads (171 video, 79
  image) that were running on 8 Dec 2026, collected from his public Meta Ad
  Library page and labelled by Jev on the seven dimensions (1,750 labels), with
  the frames Jev saw (resized to 480 px). Every number, label, date, copy and
  transcript is as collected; no briefs were written for it. Its page says
  it's an example only, not an endorsement or affiliation.

The example behaves like the demo: it's shown while you have no batches of
your own (always under `npm run demo`), it can't be changed, and it steps
aside by itself once you have a batch of your own. It lives in
`examples/hormozi/`, in the same `db/` + `storage/` shape as `demo/`, so `npm
run demo:generate` (which rewrites `demo/`) never touches it.

### Collecting

**Collect from Meta.** Search for the brand the way you would in Meta's Ad
Library, then pick its page. The button at the top only opens this panel:
nothing is collected until a page is picked and **Collect ads** pressed, and
that makes a new batch beside the ones you have. To try a failed batch again,
use **Collect again** on its card instead (below).

- Type a name. After a short pause the page lists the pages the Ad Library
  suggests: picture, name, verified tick, category, likes and Instagram handle.
  Names of two letters wait for **Search** or Enter.
  - The picture comes from Facebook's public picture address for the page
    (`graph.facebook.com/<page id>/picture`), which needs no key. If it won't
    load, the page's initial shows instead.
- **Add** a page. Up to 10 can go in one collection.
- Under the pages, **Or collect every ad that mentions “…”** collects by
  keyword instead.
- A pasted Facebook page or Ad Library link works too: it's added as it is,
  without a lookup.
- **How many ads** is per page: 50, 100, 250, 500, 1,000, 2,500 or 5,000. A
  batch holds 10,000 at most.
- The line beside **Collect ads** says what it should cost and where it stops.
  There's no spend cap to set: see *Costs and limits*.
- **Which ads** says what to ask Meta's Ad Library for, from every country:
  **Running now** (the default), **Stopped**, or **Running and stopped**. The
  line beside **Collect ads** says which will come. A pasted link keeps its own
  filters, whatever is chosen. See *Stopped ads*, below.

Two Apify Actors do the work, both through `APIFY_TOKEN`. Both are paid per
result, so there's nothing to pick or rent in Apify.

- **The page search** is `thenetaji~meta-ad-library-api-scraper`, in its
  page-search mode. A search costs under a cent and takes a few seconds, since
  each one is a short run on Apify. Each name is looked up once per visit, and
  a failed lookup isn't repeated unless you press **Search**.
  - It goes through `POST /api/ad-researcher/pages`, not a server action: the
    browser sends server actions one at a time, so a slow search would
    otherwise hold up **Collect ads** and a running batch's progress.
  - If that Actor stops working, set `APIFY_PAGE_SEARCH_ACTOR` to
    `igview-owner~facebook-page-search` or `scrapeify~facebook-page-id-finder`.
    The page reads all three.
  - If the search fails, the page says why. A pasted link or a keyword still works.
- **The collection** is `curious_coder~facebook-ads-library-scraper`.
  - If a launch's reply is lost, the batch says so and does not collect again.
    Open **Already have a collection in Apify?**, paste the run ID from Apify
    Console → Runs, and press **Load it** to read that run instead of paying twice.

**Upload ads.** One box takes everything:

- images (PNG, JPEG, WebP) or videos (MP4, MOV):
  - up to 50 files at a time and 60 MB each;
  - a video can be any length: its first 10 minutes are what's analysed;
  - files go from the browser to the app itself (`PUT /api/ad-researcher/upload`)
    and are kept in `data/`, on this computer;
- or one JSON file of ads, in the export format or raw Apify output, with 1 to 10,000 records;
- **Or paste an ad's copy** adds a single ad from its words.

Pasted copy and a JSON file each start a new batch. Uploaded files start one
too, unless the batch that's open is itself a batch of uploads: then the panel
asks where the files go, **that batch** (the default) or **A new batch**.

### Analysing

Collecting and analysing are separate paid steps. **Analyse**, on the batch's
card, sends to Jev only:

- the ads still waiting;
- the ads that failed (the button reads **Try again** when those are all that's left);
- any ad analysed by an older version of the request.

**The button is there on every batch at rest with ads not yet analysed**: one
collected and waiting, one stopped part-way, and a **Partial** one with ads
that failed, whatever they failed for (`runOffer` in
`src/lib/ad-researcher/offer.ts`). Only a job that's running takes it away;
the card offers **Stop** then.

Each ad gets seven labels: **format, hook, angle, offer, proof, objection and
CTA**. The allowed values are in `src/lib/ad-researcher/schema.ts`.

**Once started, an analysis keeps going by itself,** as long as the app is
running. The page doesn't have to stay open: a schedule inside the app looks
every minute for a job that has stopped and starts it again (see *How long
jobs run*). If you close the app mid-job, the job picks up from its last saved
ad the next time you start it. A batch of 2,500 ads takes some hours.

**Analyse a collected batch within four days.** Meta lets a collected ad's
picture or video be fetched for about four days (104 to 108 hours, measured on
every batch collected so far; a rare link, 4 in 6,400, for less). After that
its link has expired and the creative can't be read (`src/lib/ad-researcher/links.ts`).

- Under **Analyse**, the card says the day and time the waiting ads' links
  last until.
- An ad that wasn't analysed in time is set aside with a note saying so:
  *Meta's link to this creative has expired: it ran out on 21 Nov 2026, before
  this ad was analysed.* Its link says when it runs out, so Meta isn't asked
  for it.
- The batch's card then says how many ads that is, when their links ran out
  and that the ads analysed in time are kept.
- **Analyse** / **Try again** stays on the card, under that. A run costs
  nothing for these ads: they're set aside again at once, without asking Meta
  for them, and the line beside the button says so. It analyses any other
  ads left, and carries the batch on.

**Get fresh links**, on that card, is the one press that helps.

- It asks Meta for the batch's ads again: the batch's own request, through
  Apify, at the price of that collection. The line beside the button says how
  many ads, about how much, and where the spend stops (the batch's own cap).
- Each ad still waiting whose link has gone takes the link it comes back
  with. Nothing else changes: no ad is added or removed, an analysed ad isn't
  touched, and an ad's dates stay those of the day the batch was collected.
- The analysis then carries on by itself, with nobody watching (as long as
  the app is running).
- While it asks, the card reads **Getting fresh links**, with how many of
  Meta's ads have been read and how many of the batch's have a new link.
- What Apify charged is added to the batch's Apify cost.
- An ad Meta doesn't return this time (it has left the library, or fallen
  outside the number of ads the batch asks for) stays set aside. The card
  then says fresh links were fetched and on which day, and offers **Collect
  the page again** instead of the same paid request a second time.
- **Stop** while it's asking stops the job. Apify may still finish the
  request and charge for it; pressing **Get fresh links** again asks anew.
- **Analyse** and **Try again** never fetch links. Only this button does, so
  a paid request is always one you pressed.
- A batch loaded by its Apify run ID has no request of its own to make again.
  Its card offers **Collect the page again**, which opens the Collect panel
  for a new batch.

What Jev is given for each kind of ad:

- **A still:** one prepared JPEG of the image.
- **A video:** four frames at 0 s, min(1 s, ¼), min(3 s, ½) and 60% of its length.
  - The speech is added when a speech key is set.
  - **A video over 10 minutes** is analysed from its first 10 minutes, as if it ended there:
    the frames are at 0 s, 1 s, 3 s and 6 minutes, and the speech is those 10 minutes.
    So a long video costs what a 10-minute one does. The ad's note says how long the video is
    and that only its first 10 minutes were analysed.
  - **A collected video over 80 MB**, or one still arriving after 20 seconds, is analysed from the
    start of its file: the frames that are there, and the speech up to where the file stops.
    If the start alone can't be read (some videos keep their index at the end), the video's
    preview image is used instead. The note says which happened.
  - A video that states no length is sampled in its first seconds.
  - If FFmpeg can't run, the video's preview image is used instead, and the ad says so.
  - A whole video that can't be read at all still fails, and says so on the ad.
- **Every ad:** its copy and headline.

**Don't pay twice.** Jev's answers are kept by a fingerprint of the ad's copy,
its prepared frames and the model. An ad whose evidence has been analysed
before, in any batch, takes the saved answer: it costs nothing and is marked
cached.

### Reading the findings

On the page, the labels are joined with each ad's **age**: the days it ran.
For an ad that was running when it was collected, that's from its start date
until then. For one that had stopped, it's from its first day to its last (see
*Stopped ads*). Ads that share the same picture and words count as one
**creative**. You get:

- **four numbers:** ads analysed, unique creatives, creatives running 60+ days
  (**Ran 60+ days** once the batch holds stopped ads), and the estimated cost
  so far;
- **Ad archive:** the ads' pictures, 30 to a page: six across, five down.
  (A look may lay the same thirty out as a feed or a strip. See *How a look
  arranges the research page*.)
  - The top right says which ads are showing ("1–30 of 1,422"), with arrows to
    turn the page.
  - An analysed ad has a lime border and a tick. One still waiting is faded.
    One that failed is outlined in clay with a "!": click it to read why.
  - Click a picture to select the ad. Nothing is written over the pictures;
    hover for the brand, the format and the days running.
  - Picking an ad anywhere else (a picture on the graph, an example, a brief)
    turns the archive to the page that ad is on.
- **Selected ad**, beside the archive or under it: the ad's picture, how long
  it has run, how many ads use it, its words, and **See the original ad**.
  - Each of Jev's seven labels has a bar and a percentage: how sure Jev is of it.
  - **Everything about this ad** opens the rest: the pictures Jev looked at,
    what's said in a video, and the model used.
- **What stays live:** a graph of the creatives. Each one is drawn as its own
  picture, a small square.
  - Further right, it has run longer. Higher up, more ads use it.
  - **A green edge** means it has run 60 days or more; those are in the tinted
    half. **A grey edge** means under 60. The key above the graph counts both.
  - **A creative with no picture is a dot,** in the same two colours: a text
    ad, or a picture that won't load.
  - **Where creatives pile up,** a picture is drawn only if at least half of it
    shows past the ones on top. Long-running creatives go on top, then the ones
    more ads use. The foot of the graph says how many aren't drawn
    ("462 more underneath").
  - Point near a picture for its details, and click to select it. Moving over
    a pile reaches the ones underneath, one after another: the one reached is
    drawn on top, bigger. With the graph focused, the arrow keys walk the
    creatives and Enter selects.
  - **Longest-running creatives** lists the same data, longest first.
  - A creative's days are those of its middle dated ad: half of its dated
    ads, running or stopped, ran longer. Clicking the picture opens that ad, so
    the two numbers always agree.
  - A creative is plotted only if one of its ads has the dates to tell: a
    running ad with a start date, or a stopped one with its first and last
    day. Uploads and pasted copy have none.
  - The pictures on the graph are small copies: 128 pixels at most, a few
    kilobytes each. They're made when asked for
    (`/api/ad-researcher/frame/<ad>/<n>?thumb=1`) and the browser keeps each
    for a week. Nothing more is stored.
  - The graph is as wide as its card, and takes whatever height the card has
    to spare where a look stands it beside a taller panel.
- **beside the graph or under it, each format, hook, offer or angle** (**Compare by**) with
  its share of ads running 60+ days, counting only dated ads: the running
  ones, and the stopped ones by how long they ran. Click a
  row to show only those ads. **Clear filters** brings the rest back;
- **Patterns worth testing:** the format, the hook and the offer that stay live
  the longest, each with what to try;
- **The ads behind each pattern:** the examples, with the ad's words split into
  opening, body and close;
- **Write brief** (under *Write briefs for your product* on the batch's card).
  One press writes up to six briefs: one per creative, from the first analysed
  ad of each. The line under the button says so.
  - With a writer set, a brief is an original draft. Without one, it's an outline to fill in.
  - Claude (`ANTHROPIC_API_KEY`) writes at low effort into a fixed shape (title, hook, beats). If it declines on policy grounds, Anthropic reruns the request on its recommended fallback model.
  - Pressing it again replaces the batch's briefs.
  - Jev scores each brief on clarity, fit and support. The scores are a quality check, not a forecast.

The 60+ day share describes how long ads ran: up to the day they were
collected for the ones still running, to their last day for the ones that had
stopped. It is not profitability or a prediction.

### The batch's card

**The batch's card** is headed by the creator's picture and name, with the day
and time it was collected or uploaded, in your own time zone. It says
**Collecting from Meta, started…** while it's being fetched, and **Tried to
collect from Meta…** when the collection failed and left no ads. A collection
that asked for more than the running ads says so after the time:
**· running and stopped ads**, or **· stopped ads only**. **Export**, on
its right, downloads the open batch as JSON (schema version 1), without file
paths or links to stored files. **Delete**, beside it, removes the batch after
asking. **Light** and **Dark**, beside Export, switch the look's shade (see
*The look Ad Researcher wears*).

- **The activity log's times are your local time** too, with the day in front
  when it isn't today. The log itself is kept in UTC.
- **Collect again** shows on a batch whose collection failed. One press asks
  Apify for the same pages and the same number of ads; the line beside it says
  what that costs.
  - The new batch takes the failed one's place, so there is still one circle
    for that creator. Its log starts with what it replaced: when the attempt
    before ran, and its Apify run ID.
  - It's only offered when the failed attempt left nothing in Apify to load:
    the run finished with no ads, or it never started (a missing or refused
    key, no credit). After a lost launch, a stop, or a run whose results
    couldn't be read, there's no button: load that run by its ID under
    **Already have a collection in Apify?**, so it isn't paid for twice.
  - On a batch that found nothing running, **Collect stopped ads too** stands
    in front of it, in lime: the same pages and the same size, asked for their
    stopped ads as well. See *Stopped ads*.

### Stopped ads

A collection asks Meta's Ad Library for the ads running now unless you say
otherwise. A page whose ads have all stopped then comes back empty, however
many it has run. On 17 Nov 2026 a page with about 7,300 ads in the library
gave none. Stopped ads can be collected too:

- **In the collect panel,** set **Which ads** to **Stopped** or **Running and
  stopped** before **Collect ads**. The link sent to the collector is the same
  one with Meta's own setting changed: `active_status=inactive` or
  `active_status=all`.
- **On a batch that found nothing running,** press **Collect stopped ads
  too**. It asks for the same pages and the same number of ads, stopped ones
  included, and the new batch takes the empty one's place. **Collect again**,
  beside it, asks for running ads only, as the first attempt did.
  - The button is there only for that case, where every link is known to have
    asked for every running ad and nothing narrower.

What comes back, and how it's read:

- **A stopped ad is saved with its last day.** Meta reports each ad's first
  day and last day (`start_date`, `end_date`, in seconds) and whether it's
  running (`is_active`). The last day is kept in the ad's `end_date`, for
  stopped ads only. Meta gives a running ad an end date too, the last day it
  was seen; that isn't a day it stopped, and isn't kept.
- **A stopped ad counts by how long it ran:** from its first day to its last.
  A running ad counts as before, from its first day to the day it was
  collected. Both go into the same figures: the 60+ day share, the tile, the
  graph and the patterns.
  - A stopped ad with no last day isn't counted: it didn't run until it was
    collected, and there's no telling how long it did run.
  - An ad that doesn't say whether it's running (an upload, most imports) is
    shown its days and left out of the shares.
- **The page says "ran" instead of "running"** once a batch holds a stopped ad
  that counts: **Ran 60+ days**, **What ran the longest**, **Share that ran
  60+ days**, "the format that ran the longest". "Still running" would be
  untrue of some of them. A batch of running ads keeps every word it had.
  The words are in `src/lib/ad-researcher/words.ts`, picked by the batch's
  tense (`tenseOf` in `core.ts`): one place, so the panels change together.
  - A pattern says how many of its dated ads ran 60 days, and how many of
    them are still running.
- **Each ad says which it is:** "Running 12 days", or "Stopped 25 Aug 2026 ·
  ran 36 days". On the graph, a creative says "then stopped", and the list of
  longest-running creatives marks the stopped ones. A stopped ad whose last
  day isn't known says "Not running · started 95 days before".
- **The export** has each ad's `endDate`; importing it back keeps it.

Two things to know:

- **Ads that had stopped could already turn up** in a collection of running
  ads: Meta sometimes hands a few back. A batch imported from an export made
  before last days were kept can't say how long they ran. Its graph says so,
  and what to do: collect the page again, stopped ads included.
- **What was checked, and what wasn't.** The dates were read in Meta's own Ad
  Library data for stopped ads (17 Nov 2026): first and last day in seconds,
  matching the days the library shows. That the collector hands stopped ads
  over when a link asks for them rests on its own documentation, whose example
  link is one with `active_status=all`. If a collection of stopped ads comes
  back without last days, the ads are still saved and analysed, and the page
  says their days aren't known.

### The looks and the clean view

**The looks.** The four cards under the page's introduction are the recording
studio's own look picker: **Light**, **Control room**, **Creative stream** and
**Under the lens**. Pick one and Ad Researcher wears it, at once and without a
reload, here and in the studio. The research page below the cards is also
arranged the way that look's preview is. The card of the look being worn is the
pressed one, on both pages. See *The look Ad Researcher wears*.

**The clean view, for recording the page.** Press **C** (or **Clean view ↗** at
the top). It hides the controls, the batch card, the collect and upload panels,
and the app's own bar, leaving the research.

- **Exit clean view**, in the top right corner, brings them back. It stays in
  that corner however far down the page you are.
- **Esc** does the same, and so does C again.
- Esc goes first to whatever is open: it closes an ad's details, or lets go of
  a creative the arrow keys are holding on the graph, and leaves the clean
  view on the next press.
- Anything half-typed in a panel is kept. `?clean=1` in the address opens the
  page that way.

## The recording studio

`/admin/ad-researcher/studio` (**Recording studio ↗** on the research page)
animates the research for screen recordings and social clips.

- **Four looks,** picked with the cards under the page's introduction (the
  research page has the same cards in the same place):
  - **Light:** three columns on white, landscape only;
  - **Control room**, **Creative stream** and **Under the lens:** dark, landscape or portrait (4:5).
- **Length** 20, 40 or 80 seconds, **speed** 1×, 1.5×, 2× or 3×, and a scrubber.
  The address keeps the frame, length, speed and images, so a set-up can be
  bookmarked. It doesn't keep the look: that's the one remembered in the browser.
- **Images:** your analysed creatives, picked under **Images**. One prepared
  image per ad, up to 600.
  - **All creators** (what it opens on) deals every creator's images in turn,
    so a long batch doesn't crowd a short one off the stage. It's the most
    variety a wall can have.
  - Or one creator's. The menu lists each batch as its creator, as the research
    page does; two batches of one creator show their day.
  - A batch has images only once it has been analysed. Until any has, the stage
    plays on empty frames, its footer says **NO IMAGES YET**, and the page says
    how to get some.
  - Every image gets its turn whatever the batch's size.
- **Only the images are real.** Every count, label, date and score is
  simulated, and the clip's footer says so. Nothing calls a paid provider. A
  run always pretends to read the same number of records, whatever the batch's
  size, so the counters never stall on a small batch.
- **The stage's player is the studio's alone.** The research page has no
  scrubber and no recording controls. What moves there is the page itself,
  with what a batch really did, with **Play again** and a speed control of its
  own: see *How the research page moves*.
- **What moves.** Each look tells the same three beats (the creatives are read,
  what's read lands on the map, the patterns become briefs), and the hand-offs
  are drawn so the eye can follow one ad:
  - **A clip opens on an empty desk** that fills: tiles are dealt, counters
    start at zero. It **closes by easing to a stop** over its last two seconds,
    each step ticked off, so it can be used whole and ends on a still frame.
  - **Counters turn over** like a counter's digits, each rolling into its next
    figure just before it changes. Fast digits simply change.
  - **Light:** a tile lifts and flashes as it crosses the scoring edge, and a
    spark carries it through the arrow on the divider to its place on the map,
    where it lands with a ring. Every twelfth ad sends one on from the patterns
    to a brief, which is typed as it arrives.
  - **Control room:** tiles arrive unread and dim; as each crosses the reading
    line it lights up and its label is set, and a spark flies from the line to
    the map. Briefs rise into the column and are typed.
  - **Creative stream:** the pictures themselves leave the wall at the reading
    line, arc onto the map, rest a moment, then settle into their dots. The two
    briefs move along one place at a time.
  - **Under the lens:** the lens takes a frame from the film strip; a beam
    reads down it once, marking what it notices; the seven decisions are typed
    one by one with how sure each is; then the brief is written. A whole number
    of creatives fits the clip, so the last one is read to the end.
  - The same moment always draws the same frame, so pausing, scrubbing and
    recording agree.
- **The dark stage** is deeper than the dark pages around it (`--ad-stage` in
  `globals.css`): it's made to be filmed.
- **Record video** saves the animation itself, at the stage's own size:
  - 2048 × 1128 for Light, 1440 × 1000 landscape, 1080 × 1350 portrait;
  - MP4, or WebM where the browser can't make MP4;
  - the clip lasts the length divided by the speed: 20 seconds at 2× is a 10-second clip;
  - keep the tab in front while it records. **Esc** cancels.

  Record at the final speed rather than speeding a clip up in an editor, which
  makes the movement jumpy.
- **Keys:**
  - **Space** pauses and resumes;
  - **R** restarts;
  - **C** switches the clean view: the animation alone, full screen, for any screen recorder;
  - **Esc** leaves it. So does the faint **Controls · C** in the corner. The
    studio has no Exit button like the research page's: its stage is what gets
    recorded, so nothing else is drawn over it. After two and a half seconds
    with nothing moving, **Controls · C** and the pointer step aside too, so a
    screen recording shows only the stage; any movement or key brings them back.

  Keys are ignored while you type in a field, and with Cmd or Ctrl held.

### The look Ad Researcher wears

Ad Researcher has one look at a time, worn by its own pages (the research page
and the studio's page) and by the studio's stage. Both pages have the same
picker for it, in the same place: four cards under the page's introduction,
above its content.

- **Each card is a look:** a preview of it, its number, its name and a line
  about it. The look being worn is the pressed card: outlined, its number on
  lime.
- **Picking a card changes the look at once,** on that page and on the other.
  In the studio the animation also starts again from the top.
- **It's one control** (`look-picker.tsx`), so the two pages can't offer
  different looks or disagree about which is on. The line under the cards says
  the same on both.
- **Light and Dark,** beside Export on a batch's card, are a shorthand for it:
  Light wears the Light look, Dark wears the dark look this browser wore last
  (Creative stream if it has worn none). They add no styles of their own; the
  cards still pick any look.
- **The clean view hides it,** on both pages.
- **A recording locks it:** the studio's cards can't be pressed while a video
  is being recorded.
- **The previews** are one moment of each look's animation, painted from your
  own creatives: on the research page the open batch's (the small copies the
  graph loads too), in the studio the images on its stage, so a creator picked
  under **Images** shows in them. Before any batch has been analysed they show
  each look on empty frames. A preview's counters are drawn at rest.

What a look changes, and how it's kept:

- **The colours,** below, and **how the research page is arranged** (*How a
  look arranges the research page*).
- **Light** is the app's plain look. It's what you get until you pick another.
- **The three dark looks** share the studio's dark palette: a dark page, boxes
  the colour of the app's ink, white type and lime accents. Lime is still
  only a fill: what sits on it stays dark. Each look adds a touch of its own:
  - **Control room:** squared boxes, labels in mono, a faint grid behind the page;
  - **Creative stream:** softer boxes, the big figures in lime, a wash of lime
    from the top corner;
  - **Under the lens:** the selected ad's picture is outlined in lime and glows,
    and a line reads down it once each time you pick an ad.
- **It's remembered in the browser,** for a year, in a cookie
  (`ad_researcher_look`). Another browser keeps its own. Nothing is saved in
  `data/`.
- **The page is drawn in it from the start.** The server reads the cookie, so a
  dark page never flashes white while it loads.
- **A page already open changes too:** one you come back to with the Back
  button, or one left open in another tab, picks the look up when you return.
  That includes the studio: its stage follows as well.
- **The look isn't in the address.** The studio's stage always opens on the
  remembered look. An old link that names one (`…/studio?look=control`) opens
  in the remembered look and loses that part of its address; the frame, length
  and speed it names are kept.
- **A recording keeps the look it started in,** whatever is switched elsewhere
  while it runs, and the studio takes up the new look when it stops. The stage
  always draws in the app's own colours, whatever the page around it wears.

The colours are in `src/app/globals.css`, under *Ad Researcher — the looks*:
each look redefines the app's tokens inside `data-ad-look`, so components
need no changes as long as they keep to the tokens. Reading and saving the
choice is `src/lib/ad-researcher/look.ts`; the picker is
`src/app/admin/ad-researcher/look-picker.tsx`, and Light and Dark are
`light-dark.tsx`.

### How a look arranges the research page

A look also lays the research page out, the way it lays out the studio's stage:
each layout is the look's preview card, made of the page's own panels. The five
panels are the same in every look (the ad archive, the selected ad, what stays
live, the patterns worth testing, the ads behind each pattern). Only where they
go changes. The summary above them and the briefs below stay where they are.

On a desktop (1280 pixels wide and up):

- **Light:** three columns.
  - The archive, with the selected ad under it. In this narrow column the ad's
    picture is small, with its name and words beside it and its labels across
    the column underneath.
  - What stays live: the graph, with the shares under it.
  - The patterns worth testing, one card under the other.
  - The ads behind each pattern run under the first two columns.
- **Control room:** three columns.
  - The archive as a tall feed: three across, ten down.
  - The graph, with the selected ad under it.
  - The patterns, one card under the other.
- **Creative stream:** the wall (five across) beside a wide map. The shares sit
  under the map in two columns. The selected ad is a band across the page
  underneath, then the patterns in a row.
- **Under the lens:** one panel under the other. The thirty ads are a strip
  across the top, two rows of fifteen. The selected ad's picture is big, with
  its labels beside it. The map is underneath.

Narrower than that:

- **A laptop (1024 to 1279 wide):**
  - Light: the archive and the selected ad side by side, the graph across the
    page under them, the patterns in a row.
  - Control room keeps its feed beside the graph and the selected ad. The
    patterns go underneath, in a row.
  - Creative stream keeps the wall beside the map, four across.
  - Under the lens is the same as on a desktop.
- **A tablet or a phone:** every look is one column.
  - Light keeps its plain single column.
  - Control room's feed has bigger pictures, four across.
  - Creative stream has the map straight after the wall, before the selected ad.
  - Under the lens has the big picture.

Where two panels stand side by side, the shorter card is stretched to the
taller one. The layouts are sized so the spare height falls to the card with
the graph in it, and the graph grows into it.

The layouts are in `src/app/globals.css`, under *Ad Researcher — the looks'
layouts*. The page names its panels (`data-ad-area`, inside `data-ad-stage`)
and a look only says where each goes, so a panel needs no changes to be moved.
A panel a layout reaches into has a hook of its own (`data-ad-tiles`,
`data-ad-twoup`, `data-ad-labels`, `data-ad-picture`, `data-ad-bars`,
`data-ad-shares`, `data-ad-cards`).

### How the research page moves

The research page moves the way the studio's stage does, but with what a batch
really did. It is the page's own panels that move. There is no scrubber and
nothing to record; what you can do is play a finished batch again and choose
how fast it plays (see *Replay*, below).

**What moves:**

- **A strip over the batch's research.** It says whose batch it is and what
  it's doing, and has a clock, a line of how far the batch has got with a light
  at its head, and the four steps: collect (or upload), read and label, find
  patterns, write briefs.
  - A step is ticked when the batch itself says it's done: ads saved and no
    collection running; no ad left to analyse; every ad read and a pattern
    ranked from them; briefs saved and none being written.
  - The clock is real. While a job runs it shows how long this stretch of work
    has run. At rest it shows how long the ads took to read: the time from one
    ad being finished to the next, added up, with breaks of five minutes or
    more left out. Both are read from the ads themselves, because the activity
    log keeps only its last eighty lines and a long analysis outlives them.
  - A collection has no end to measure against (how many ads a page has isn't
    known until they're all in), so its line moves back and forth instead.
- **The four counters** turn like a counter's digits, each rolling into its
  next.
- **The archive's tiles** are dealt as a run opens. Each waits unread (faded,
  as an ad that's still waiting is), then is read and lights up with its tick.
  - Where the reading has got to is shown as the look's stage shows it: a line
    across the feed in Control room and Creative stream, an edge crossing each
    row in Light, the one lit frame in Under the lens.
  - In Control room and Creative stream a tile that's been read carries what it
    was labelled (its format), as the studio's feeds do.
  - In Creative stream a light sits at the end of the reading line, where the
    pictures leave the wall.
  - An ad the job has in hand at that moment pulses.
- **The map.** A creative comes onto the graph as the first ad that uses it is
  read. It's flown there from where the reading is, with a trail behind it, and
  lands with a ring.
  - What flies is the look's own, as on its stage: a spark from the edge
    (Light) or from the end of the reading line (Control room), and the
    creative's own picture in Creative stream and Under the lens (there it
    leaves from the foot of the lens).
  - The two figures over the graph count up with it.
- **The patterns' rows.** Each row's figures count as the reading goes, the way
  the list counts them, and its bar grows to its share with a light at its
  head.
  - They are the real figures at each moment, so a share can go down as well as
    up before it settles on the batch's own.
  - With a filter on, the map's figures and the rows are the filter's, not the
    whole batch's. They're left as they're drawn.
- **The cards.** Each pattern found, and each brief, is written out in its
  turn. The card waits out of sight, rises into place and its headline is
  typed. Then the rest of it is there, and a brief's scores fill one after
  another.
  - Each look writes as its stage does. The dark ones type 34 letters a second
    with a lime caret, draw the line across the card's top as they go, and
    bring in the rest of the card once the line is written. Light types 60 a
    second with an ink caret, and its card arrives whole.
  - A card is only written while it's on screen, so it's seen being written.
    Played in, the cards on screen as the run opens each have their moment in
    it. One further down the page is written when you scroll to it.
  - Nothing under a card moves while it's written: the headline keeps the room
    the whole of it needs.
  - While a job runs, a brief is written out as it arrives. The cards the page
    already had are left as they are.
- **Under the lens.** In that look the "Selected ad" panel shows the creative
  being read, up close, as the studio's lens does.
  - The frame it takes drops out of the strip into the panel, the lens's
    corners close on the creative, and a line reads down it once.
  - Its seven labels are written one after another: the value letter by
    letter, then how sure Jev is of it. A label still to come is a blank. A
    count beside the panel's title ("3 / 7") says how many are written.
  - Played in, seven creatives are read like that across the run. While a job
    runs, the last creative of each burst is.
  - **The studio's three boxes are drawn on the creative, for show.** As the
    line passes, HOOK, SUBJECT and CTA come up where the stage draws them, each
    with four corners closing in and its name on a lime tag, and they go as the
    turn ends. They are decoration: the same three places on every creative,
    nudged a little from one to the next. Jev's labels don't say where in a
    picture anything is, and the boxes don't either. The ad's real labels are
    the ones written beside it.
  - Pick an ad, turn the archive or filter, and the panel is yours: the lens
    lets go. When it lets go, the ad it had stays picked, so nothing jumps.
  - The other three looks' stages have no lens, and their panel is left alone.

**When it moves:**

- **A finished batch is played in when it's opened.** Twenty seconds (at 1×),
  at the studio's pace and along its run curve, from an empty desk to the
  batch's own figures. The thirty tiles on show stand for the whole batch.
  - Once per batch per visit. A visit is over once six hours have gone by
    without a batch being played in.
  - In the clean view it plays every time the page is opened, since that view
    is there to be recorded: reload to see it again.
  - A click anywhere, or Esc, ends it at once, on the batch's figures.
- **A job is followed as it works.** The page asks every two seconds what the
  job has done, and the archive, the graph, the patterns and the counters
  follow.
  - What the job has done is played in bursts at the studio's pace, not one ad
    every few seconds. A burst goes once eight ads are waiting, or twenty
    seconds after the first began to wait, or when the job ends.
  - So the "ads analysed" counter can be a few ads behind the batch card's own
    count for a moment. It never runs ahead of it.
  - The archive follows the job. It shows the page the job is on (a big batch's
    job is soon far past the first thirty ads) and turns when that page is
    done, once the ads finished last on it have been read. Turn the archive
    yourself, pick an ad or filter, and the page is yours until another job
    starts.
  - When the job ends, the page comes to rest once what its last burst set
    going is over: a creative in the air, a card being written, a creative the
    lens has only just taken.
- **With "reduce motion" asked for, nothing is played.** The page shows where
  the batch stands, and still follows a job.

**Replay.** Beside **Export** on a finished batch's card are **Play again**,
the speed pills and **Light** / **Dark**.

- **Play again** (or **R**) plays the finished batch's animation from the
  start, the same one it was opened with. It never starts a job, asks Meta or
  spends anything.
- **Speed:** **0.5×**, **1×**, **2×** or **4×**, and **Pause**. A speed can be
  changed while it plays, and nothing jumps: the page runs its own clock at
  that speed. A click on these pills changes how it plays; it doesn't end it,
  as a click elsewhere does. The last speed is remembered in this browser.
- **Space** pauses and resumes while something is playing. With nothing
  playing, or with a button focused, Space does what it normally does.
- Keys are ignored while you type in a field, and with Cmd, Ctrl or Alt held.

**How it's built:**

- React draws the page as the batch stands. A conductor
  (`src/app/admin/ad-researcher/live-stage.tsx`) holds back what hasn't been
  played yet by marking the page's own elements, once a frame. It only writes
  where React doesn't, and takes every mark off when it stops. So the page at
  rest is always the page as it's drawn, with the batch's own figures.
- The arithmetic is `src/lib/ad-researcher/live.ts`. The feed is
  `use-run-feed.ts`, which asks the `runFeed` action. How each mark looks is in
  `globals.css`, under *Ad Researcher — the page in motion*. The speed control
  is `speed-control.tsx`.
- The timings are the stage's own: `DEAL`, `CLOSE`, `ROLL`, `FLIGHTS`,
  `LANDING`, `TYPING`, `WRITING`, `LENS`, `NOTICING` and the run curve in
  `motion.ts`.
- The one thing the conductor draws is what's in the air: the trail behind a
  creative on its way to the map, the creative, the ring where it lands, and
  the line from the frame the lens takes down to the lens. That's on one canvas
  laid over the window, drawn with the engine's own curve and trail (`curveAt`,
  `drawTrail`), taking no clicks, and put away when nothing is in the air.
- What differs between the looks is said in the stylesheet, and the conductor
  reads it from there. It never asks which look it's in. What flies and where
  from is `--ad-flight` and `--ad-flight-from`; the pace a card is written at
  is `--ad-writing`; whether the look has a lens is `--ad-lens`.
- A line the page writes out is a `Typed`: the page's own text, with an empty
  span beside it that only the conductor writes in. A card says what it is
  with `data-ad-card`, and a label with `data-ad-label`.
- The lens's line and its three boxes are `LensMarks`, in the picked ad's
  picture: the page's own elements, out of sight until the conductor shows
  them. Where each box is, when it shows and how far it's nudged are the
  engine's own (`NOTICED`, `noticedAt`, `noticedNudge`, `lensSweep` in
  `motion.ts`), which the studio draws by too. They take nothing from the ad.
- The one thing the conductor asks of the page is which ad is up close, under
  the lens (`Play.show`). The page draws that ad in its own panel, as it would
  one the reader had picked, and says no once the reader has the page.
- A counter is asked for by a name the page gives it (`data-ad-count`), and a
  bar likewise (`data-ad-bar`). The page says what each reads with so many ads
  played (`Play.figure`, `Play.bar`).
- A batch about to be played in is drawn by the server with what will be
  played held back, so the finished page doesn't show first and then start
  again. Which batches have been played in is in a cookie
  (`ad_researcher_played`). If the browser never runs the page's script, what
  was held back is shown after five seconds.

## Variations

`/admin/ad-researcher/variations?run=…` (**Variations ↗** in the research
page's header, beside **Recording studio ↗**) plays one batch in the setup
you pick, to show what the research looks like in motion. It adds to Ad
Researcher; nothing on the research page or in the studio changes for it.

**The picker** is five cards under the page's introduction, each a preview
painted from the batch's own creatives:

| Card | What plays |
|---|---|
| NEW · Reference / Light | The three-column layout on white: scan the Ad Library, Jev classifies the ad, turn patterns into briefs |
| 01 · Control room | A continuous image feed, a calmer graph, the patterns and a feed of briefs |
| 02 · Creative stream | The images leave the wall and settle onto the map; the research becomes a brief |
| 03 · Under the lens | Big creatives under a lens with their seven decisions read out, a map building underneath |
| 04 · Replay the run | The saved run played back: the wall, the counters and the map on one clock |

**The four studies** are the motion studies as they were first drawn
(`variations-paint.ts`), kept line for line: the same layouts, timings and
motion, on one canvas from one clock. The recording studio's engine
(`motion.ts`) is a separate, reworked set of the same four and is untouched.
The player has play and pause, start again, the length (20, 40 or 80 seconds),
the speed (1× to 3×), the frame (landscape or portrait; the light study is
landscape only), a scrubber and the clean view. **Space** pauses, **R** starts
again, **C** hides the controls and **Esc** brings them back.

**Everything on the stage is the batch's own** (`variations.ts`, the same
functions the research page counts with): the pictures are its analysed
creatives, the counters count its ads and their saved labels, the map places
its creatives by how long they ran against how many ads use them (60 days
marked), the patterns are its formats with their real share at 60+ days, the
lens reads out an ad's real labels, and the cards are its briefs (or, while it
has none, its patterns worth testing). Where the first studies showed made-up
figures, these show the batch's, or nothing: a batch with no briefs says so on
its card. Only the pace is the player's. The light study's cost is what the
analysis really cost, and says "no paid calls" when that wasn't recorded.

**Replay the run** (`replay-run.tsx`, on `replay.ts`) reads the batch's saved
ads in the order they were analysed, with the thumbnail wall, the counters
(ads, typed decisions, creative families, the analysis cost), the creative map
(the creative landscape, or age & family size) and *Inside the creative* all
on one clock, so they never disagree. **Close-up · each ad** gives each ad 1.6
seconds: its frames, then its labels one by one, then its flight from the wall
to its place on the map. **Timelapse · full run** plays the whole batch in 20,
40 or 80 seconds. **Show all results** puts the replay away. The same keys
work: Space, R, C and Esc.

**No paid calls, no writes.** The page reads the batch and plays it. Nothing
is analysed again, no provider is asked anything, and nothing is saved. The
address keeps the batch, the setup and the settings (`variant`, `format`,
`duration`, `speed`, `scan`, `seconds`, `clean`), so a set-up can be
bookmarked.

## How long jobs run

A collection or an analysis can take hours, so the work is cut into short
steps (`src/lib/ad-researcher/worker.ts`) that run in the background inside the
app's own Node process. Nothing waits for them: the page follows a job by
asking how far it has got.

1. A step claims the batch with a short lease (`ad_researcher_claim`), so two
   steps never work the same batch.
2. It works for about 40 seconds at most:
   - one Apify status check or one dataset page (250 records);
   - or a batch of ads, prepared and classified four at a time;
   - or one brief.

   It saves after every ad.

   A step is over within a minute, whatever happens inside it, so a slow
   download or a busy provider can never hold a batch for long:
   - a remote picture or video has 30 seconds to arrive (a video still arriving after 20 is sampled from what has arrived);
   - an ad's own work is over by 50 seconds in. Its speech is asked for only if 8 seconds or more are left, and the
     request gets at most 30 seconds, waits included: a speech provider that says "try again in N seconds" is asked
     again only if that fits;
   - Jev's answer is waited for until 55 seconds in, no longer.
3. It releases the lease (`ad_researcher_release`), and the next step starts,
   and the next, until the job is done (`advanceWhile` in `kick.ts`). FFmpeg
   and sharp are loaded only when a step runs.

**A chain of steps that stops is started again.** If the app is closed
mid-job, or a step fails, the chain stops. Two things start it again, and the
job carries on from its last saved ad:

- **the schedule** inside the app, every minute while it's running. It looks
  for a batch with a job that no step is holding and that has been quiet for
  20 seconds, and starts it again. It does no work itself, and leaves alone a
  batch a step still holds. This is what lets a job run with nobody watching,
  and what picks a job up again after you restart the app;
- **the batch's own page**, while it's open: it does the same check every two
  seconds.

So keep the app running while a job runs. Closing it pauses the job; starting
it again resumes it within a minute.

- **A batch that was already under way when its links ran out** is finished
  by the schedule in a step or two: every waiting ad whose link has expired is
  set aside together, with its note, and nothing is asked of Meta or paid for.

**Get fresh links** is the start of an analysis job, not a job of its own
(`stepRefresh` in `worker.ts`). The job launches the batch's request again on
Apify, waits for it, reads the answer 250 rows at a time and gives each
waiting ad its new link, then goes on to analyse. It keeps a collection's
rules: the launch is paid for and never made twice unseen, and anything that
stops it stops the job with the reason, the batch left as it was. Where it
has got to is kept beside the batch's request (`apify_input.refresh`, see
*What's stored*), so the first collection's record stays what it was.

While a job runs, the page asks every two seconds what it has done (`runFeed`):

- it gets the counts, the ads that changed since it last asked, and the briefs, and shows them as they come (see *How
  the research page moves*);
- under **Activity log** it shows the cost split and what happened;
- if the chain has stopped, the page starts it again once it has been quiet for 20 seconds, as the schedule does.

**Stop** ends the job after the current step. **Analyse** resumes it.

The safety rules:

- **A paid call whose answer was lost is never repeated automatically.**
  - An ad left half-done by a dead step is marked *Interrupted… the answer may have been billed already*, not silently re-sent.
  - An Apify launch whose reply was lost is checked in Apify Console, then loaded by its run ID.
  - A page search is never retried by itself.
- **A provider refusing access stops the job with the reason.** That covers 401, 403, 429 and 529.
  - What's done is kept.
  - What's left waits for **Analyse**.
- **Identical evidence is analysed once.**
  - A Jev answer is cached by a fingerprint of the copy, the prepared frames and the model.
  - A repeat costs nothing and is marked cached.

## How a batch's ads are read

Opening a batch reads every one of its ads with their labels (`loadRunAds` in
`src/lib/ad-researcher/store.ts`). They're read a hundred positions at a time,
four requests side by side, and put back in order. The export reads them the
same way.

- **Why in pieces.** A batch has no upper size, and a hundred ads with their
  labels are about 800 rows, whatever the batch: each read stays small. A read
  that fails is made once more before the page gives up.
- **The counts on the page** come from the ads just read, not from going
  through them a second time.

## What's stored

Everything is kept in the `data/` folder at the app's root. Every file is
written whole (to a temporary file, then renamed over the old one), so a crash
never leaves half of one.

The tables are JSON files under `data/db/`:

| File | Holds |
| --- | --- |
| `ad_researcher_runs.json` | One collection or import: its job, status, Apify run, costs, a short activity log and the step lease |
| `ad_researcher_ads.json` | Each ad: its copy, dates (including `end_date`, the last day a stopped ad ran), links, media, prepared frames, status, and how it was analysed (model, tokens, cost, cached) |
| `ad_researcher_labels.json` | Seven per ad: dimension, value, confidence |
| `ad_researcher_briefs.json` | Up to six per run, with Jev's review scores |
| `ad_researcher_cache.json` | Jev answers by fingerprint |

Each table keeps its keys (one ad per batch and ad id, one label per ad and
dimension). The lease functions `ad_researcher_claim` and
`ad_researcher_release` behave as they always did: a claim takes a batch that
has a job and no live lease (or its own), for a few seconds to fifteen
minutes, and counts the step; a release lets it go.

A batch's `apify_input` is the request it made to Apify. Two notes may sit
beside it there, and neither is ever sent to Apify (`collectionInput` in
`links.ts`):

- `refresh`: a request for fresh links that is under way: when it was asked
  for, Apify's run and dataset, and how far the reading has got. It's there
  only while the job is getting the links.
- `refreshed`: how the last one ended: when, and how many ads got a new link.

Files are kept under `data/storage/ad-researcher/`, one folder per batch. PNG,
JPEG, WebP, MP4 and MOV are accepted, up to 60 MB each. It holds:

- uploads;
- the prepared JPEG frames Jev saw;
- their small copies for the graph and the previews.

Frames reach the page through `/api/ad-researcher/frame/{ad}/{n}`.

**Delete** removes the batch's rows and files. In the tables a batch is a row
of `ad_researcher_runs`; the page calls it a batch.

The demo batch is kept apart, in `demo/`, in the same shape, and is only ever
read. So is the built-in example, in `examples/hormozi/`.

To back everything up, copy the `data/` folder. To start afresh, stop the app
and move `data/` out of the way; `npm run setup` makes a new one.

## Costs and limits

- **Apify, collecting:** $0.75 per 1,000 ads. The page works the spend cap out
  from the size you pick and passes it to Apify as `maxTotalChargeUsd`:
  - twice the estimate, never under $0.25 nor over $20;
  - 500 ads is about $0.38 and stops at $0.75; 5,000 is about $3.75 and stops at $7.50;
  - the batch shows Apify's reported usage when it finishes.
- **Apify, fresh links:** the price of collecting the batch again, since that is what it does: the same request, with the batch's own cap. For a batch of 2,500 ads that's about $1.88, and it stops at $3.75. It's added to the batch's Apify cost.
- **Apify, the page search:** under a cent a search, and no single search may charge more than $0.25.
- **Jev:** estimated from input tokens at $0.042 per million.
  - It covers images when sent, plus the brief reviews.
  - It's an estimate, not an invoice.
  - Calls whose usage couldn't be read are counted separately as *unknown usage*.
- **The brief writer:** not in the page's estimate. Claude Opus 5.5 costs $4 / $20 per million input / output tokens, a few cents a brief; its usage is in the Claude Console.
- **The demo batch:** free. Nothing in it was billed, and it can't be analysed.
- **The built-in example:** free to look at: it was collected and labelled once, before it shipped, and it can't be analysed again.
- **Size limits:**
  - a batch holds up to 10,000 ads;
  - uploads: 50 files at a time, 60 MB each;
  - speech audio is capped at 25 MB;
  - text evidence is capped at 60,000 characters per ad.
- **Media:** `sharp` does the image work. A bundled static FFmpeg build (`@ffmpeg-installer/ffmpeg`, GPL, run as a separate program, not linked) samples frames and audio inside the worker only.

## When something goes wrong

Start with `npm run doctor`: it checks Node, the packages, the `data/` folder,
the port, which keys are set and whether each service answers. Messages the app writes while it works appear in the
terminal it was started from.

- **"Add X to your .env file, then restart (Ctrl+C, then npm start)."**: the key named isn't set. Add it to `.env`, stop the app with Ctrl+C and start it again with `npm start`.
- **"This is a built-in example batch, so it can't be changed."**: you pressed something that would change the demo batch or the built-in example. Collect or upload a batch of your own; they step aside by themselves.
- **A batch's page says "This page couldn't load"**: the app couldn't read the batch. The terminal has the reason, after "Couldn't load the run's ads:".
- **"Apify may have started it without the reply reaching us…"**: find the run in Apify Console → Runs, then open **Already have a collection in Apify?**, paste its ID and press **Load it**.
- **"Interrupted while being analysed…"**: a step died mid-ad (for example, the app was closed). Press **Try again** (or **Analyse**) if you're happy to pay for it again.
- **"Provider HTTP 401/403/429"**: the provider refused the key or rate-limited it. Fix the key or wait, then press **Analyse**.
- **An ad's note says "Speech unavailable: Provider HTTP 429…"**: the speech provider was busy (too many requests for the plan the key is on) and there wasn't time in the step to wait for it. The ad was analysed from its pictures and words, without its speech. It happens most when two batches are analysed at once, or a batch has many long videos: each sends up to ten minutes of sound.
- **An ad's note says "Speech skipped: fetching and sampling this video left no time to read its speech."**: the video took most of the step to arrive. Same result: analysed without its speech.
- **A batch sits on "analysing" and nothing moves**: its chain of steps has stopped. Make sure the app is still running: the work happens inside it. The schedule starts a stopped job again within a minute while the app runs, whether or not the batch is open (see *How long jobs run*). If you had closed the app, start it again with `npm start` and the job resumes from its last saved ad. If it still doesn't move, the terminal says why.
- **"N ads can't be analysed: Meta's links to their creatives have expired."** on a batch's card: the batch wasn't analysed within the four days Meta's links last, so those creatives can't be fetched any more. Nothing is wrong with the keys. **Try again** still runs the batch, but it sets these ads aside again: it can't bring a link back. Press **Get fresh links** on the card: Meta is asked for the same ads again (the card says what that costs), the waiting ads take their new links, and the analysis carries on by itself. The ads analysed in time are kept.
- **"Fresh links were fetched on …, and these ads still couldn't be read."**: Meta's library didn't return those ads this time, or no longer serves their files. They stay set aside. **Collect the page again** starts a new batch from what the page shows now.
- **"Fresh links weren't fetched."** in the activity log, with a reason on the card: the request to Apify failed or was refused, and the batch is as it was. The reason is Apify's own (a refused key, no credit, a run that ended without results). Fix what it names and press **Get fresh links** again. "The request for fresh links may have started…" means the launch's reply was lost: check Apify Console → Runs before asking again, since a run that's there has been paid for.
- **"Stopped while getting fresh links."**: someone pressed **Stop**. Apify may still finish that request and charge for it. Press **Get fresh links** to ask again.
- **An ad's note says "Meta's link to this creative has expired…"**: the same thing, said of one ad: the day its link ran out, or what Meta's CDN answered (403, 404 or 410) when the link didn't say.
- **A collection says "Apify refused APIFY_TOKEN (HTTP 401)…"** or **"(HTTP 403)…"**: Apify didn't accept the key, at the launch or while reading the run. Copy the current token from Apify Console → Settings → API & Integrations into `APIFY_TOKEN` in your `.env` file and restart the app. If the run had already started, the message names it: load it by that ID under **Already have a collection in Apify?** instead of paying for it twice. A refused key is always said in these words; it never shows up as a collection with no ads.
- **"Apify's run succeeded but returned no ads…"**: the run finished and its dataset was empty. The message shows what was asked for: how many ads, each Ad Library link (clickable), and what the link means in words (page or keyword, active status, country, ad type, dates), then Apify's own note on the run and the run's ID. Open the link. If Meta shows ads there, the collector was blocked by Meta or was having an outage: collect again later. If Meta shows none, the link is the problem: a link pasted from your own browser carries your country, so it reads, say, "GB only" where a page picked by name reads "every country". Either way, **Collect again** on the batch's card asks for the same ads once more.
- **You pressed Collect from Meta on a failed batch and nothing changed**: that button opens the panel; it doesn't collect. Press **Collect again** on the batch's card. If the card's time is hours old, it's still showing the earlier attempt.
- **"…none of the N rows it returned were ads. Apify reported: ADS_NOT_FOUND…"**: the Actor writes its problems into the same dataset as the ads. Those rows are reported here and never saved as creatives.
- **A batch labelled "No running ads": "No ads are running on this page right now."**: the run succeeded, every link asked for every running ad in every country, and all the Actor wrote in place of ads was `ADS_NOT_FOUND`. That's an answer, not a failure, so the card says it plainly instead of in red, with two links to Meta's Ad Library: **running now** (the link that was used) and **everything it has run** (the same search with stopped ads too). That collection asked for running ads only, so a page whose ads have all stopped comes back empty however many it has run. If the first link does show ads, the collector was blocked or was having an outage: collect again in an hour. Otherwise press **Collect stopped ads too** to bring in what the page has run, or **Collect again** once ads are back on. Anything else stays a collection error with the full explanation: another problem reported, an empty dataset, a run that didn't succeed, a request that already asked for stopped ads, or a pasted link narrowed to a country, an ad type, a kind of media, a platform or dates (there "none" only means none like that, and the explanation says to change the filters).
- **The page search says "Apify refused APIFY_TOKEN…"**, **"…no credit left…"**, **"…couldn't find the page search Actor…"** or **"…took too long…"**: the lookup failed, and nothing was collected. Fix what it names, or paste the page's Facebook link, or collect by keyword. For a missing Actor, set `APIFY_PAGE_SEARCH_ACTOR` to one of the other two.
- **The search lists nothing for a brand you know runs ads**: check the spelling, try the name as it appears on the brand's Facebook page, or paste that page's link.
- **"Media unavailable (403)…"** or **"(404)…"** on an ad: Meta's CDN refused the creative. If its link had run out, the batch's card counts it with the other expired ones. If not, press **Try again**, and collect the page again if it keeps happening.
- **An upload is refused**: only PNG, JPEG, WebP, MP4 and MOV are taken, up to 60 MB each and 50 at a time.
- **"Brief failed: Claude refused ANTHROPIC_API_KEY…"**: the key is wrong, expired or disabled in the Claude Console. Replace it in your `.env` file and restart the app.
- **"Brief failed: Claude took too long…"** or **"…overloaded…"**: nothing is retried automatically. Press **Write brief** again; it rewrites the batch's briefs.
- **A creator's circle shows a letter, not a picture**: the batch has no Facebook page behind it (a keyword, a pasted link without a page id, or uploads), or Facebook didn't serve that page's picture. Nothing else is affected.
- **The app won't start because the port is taken**: something else is using 3777. Start it with another port, e.g. `PORT=3888 npm start`.

## Tests

`npm test` runs the suite and `npm run typecheck` checks the types.

- `tests/ad-researcher/*.test.ts` (vitest) covers:
  - the taxonomy and the normalizer;
  - the summary and findings;
  - the graph (`graph.test.ts`): round axes that always show the 60-day line, one point per dated creative, repeats nudged apart, the nearest creative to the pointer, and the arrow-key order; which creatives are drawn where they pile up (long-running on top, each picture at least half clear of the ones above it, a dot for a creative with no picture, no more pictures than the cap);
  - a creative's small picture (`frame-route.test.ts`): a JPEG of 128 pixels at most in the frame's own shape, kept by the browser for a week, a 404 for a missing ad, frame or file, and the whole frame still handed on;
  - the page search (`pages.test.ts`): the request each lookup Actor takes, the rows each returns, what a refused or slow lookup says (never the token), the Ad Library link a pick stands for, pasted links, and what a collection costs;
  - the creator behind a batch (also `pages.test.ts`): the name without its date, the page the batch was collected from, batches with no page, and the day as it's shown;
  - a collection that found nothing because nothing is running (also `pages.test.ts`): the saved explanation word for word, read as an answer with the link that was used and the same search with stopped ads too; several pages and searched words; still an error when the Actor reported anything else, returned nothing, didn't succeed or had been asked for stopped ads too; said only of a link that asked for every running ad in every country (not one narrowed to a country, an ad type, a kind of media, a platform, dates or one ad, though a link copied from the Ad Library with its ordering still counts); and still collectable again;
  - stopped ads (`stopped-ads.test.ts`): a stopped ad as Meta's library reports it, saved with its first and last day and read back; a running ad's end date not taken for one; how long an ad ran, running, stopped, stopped with no last day and of unknown status, and how each panel words it; the figures counting stopped ads by how long they ran, alone and beside running ones; a batch of running ads keeping every figure and word it had; the links for stopped ads and for both, differing from the usual one in that setting only; what a batch remembers it asked for; and the request made from a batch with nothing running;
  - a failed collection (also `pages.test.ts`): the old one-line reason shown as the full explanation, the request a batch is collected again with, when Collect again is offered and when the run must be loaded by its ID instead, and the day and time in the reader's own time zone;
  - reading a batch back (`store.test.ts`): a batch of 1,000 ads read whole and in order, in small pieces; four requests at a time; gaps and shared positions; a failed read made once more; and a count that fails, which is an error and never "no ads";
  - opening a researched account (`batch-page.test.ts`): the page run as the server runs it, against a stand-in store (`fake-db.ts`). A 1,000-ad account and a small one; no account named, or one that isn't there, going to the newest account's own address (an open panel and the clean view kept), past a newer one whose collection failed, which still opens when asked for and is named in the row as having no running ads or a collection error;
  - the player (`stage.test.ts`): the studio shows its stage player and the research page doesn't, with no scrubber or recording of its own; the engine is asked to draw only by the player and the look picker's previews;
  - the replay speed (`speed.test.ts`): 0.5×, 1×, 2× and 4×, 1× for anything else that was remembered, remembered in the browser, and set beside Play again in the same pills as Light and Dark;
  - the research page in motion (`live.test.ts`): the play-in running on the studio's own run curve over its first clip length; counters that read, at every moment, what so many of the batch's ads really add up to, and end exactly on the page's figures; when each creative comes onto the map; the patterns' rows counted ad by ad as the list counts them, ending on the list's own rows; the flight being the engine's own curve, trail and timings, with what flies in each look said in the stylesheet; the map's and the rows' figures being counters only while they're the whole batch's; when each card is written, and that the last begins with room to be finished; the seven creatives the lens reads, each for as long, and every label Jev can give being written before the lens moves on; the cards written at each stage's own pace, only on screen, and only a job's own while a job runs; the lens being Under the lens's alone, with the ad's real labels beside it and the stage's three boxes on it for show, and letting go when the reader takes the page; the cookie that remembers a batch was played in, and the one rule the server and the page both go by; Play again; when a burst goes; where in the batch a job is, and that the archive follows it there until the reader takes it; a changed ad taking its own place; which steps are done at each stage of a batch; the strip's word and its line; how long the ads took, read from the ads with the breaks left out; where a job's clock starts, with its start in the log and after it has left the log; and, read from the sources, that the page moves with its own panels, writes only where React doesn't, uses the stage's timings, holds nothing back where less motion is asked for, styles each look's reading mark in the stylesheet alone, and asks after a job through one read-only question;
  - the Jev, Apify, speech and writer requests, from recorded responses (no key ever appears in an error);
  - Claude as the writer (`claude.test.ts`): the request it sends, fallbacks on and no retries, refusals, cut-off and malformed answers, a refused key, and the step deadline;
  - the look (`look.test.ts`): which look a saved value stands for, reading it from the browser's cookies, what's saved, that both pages show the one picker, and that every look but Light has its colours in `globals.css`;
  - the looks' layouts (also `look.test.ts`): every look places all five panels at each width it lays out, no two looks share a layout, Light changes nothing below a desktop's width and sets no colour of its own, and every hook a layout uses is on the page;
  - the clean view (`clean-view.test.ts`): the research page's Exit button, fixed in the corner and in sight; Esc and C; the studio's left as it was;
  - Variations (`variations.test.ts`): the replay clock and the map's layouts held to the tests they came with; every figure the batch's own (its ads, labels, creatives, map, patterns and briefs, or its patterns worth testing), and nothing made up for a batch with nothing analysed; the light study's feed never scanning past the batch's ads; every study drawing wide and tall from the first moment to the last, writing the batch's creator, ads and briefs and none of the first studies' made-up words; the research page keeping its studio link, clean view and look picker and gaining the Variations link; the page calling no provider and writing nothing; and its keys;
  - the studio's animation (`motion.test.ts`): every look and framing paints on a stand-in canvas at every length, it says Ad Researcher and that it's simulated, the same moment always draws the same frame, a batch's pictures are drawn where there are some and empty frames where there are none, a clip opens on an empty desk and closes with the work done (Under the lens on its last creative, all seven decisions made), the clock starts from rest and eases to a stop, each ad is counted once as it crosses the scoring edge and its spark leaves at that moment, and every picture gets its turn whatever the batch's size;
  - the image and video preparation with the real sharp and FFmpeg, and that every ad prepared at the same moment gets FFmpeg;
  - a step's time (`long-video.test.ts`, `providers.test.ts`): a speech provider answering "too many requests, try again in 30 seconds" is asked once and the ad goes on without its speech; a wait that fits is waited out; with no time left the speech isn't asked for; a request given a time to be done by stops there;
  - long and big videos (`long-video.test.ts`): a real 12-minute video prepared as the worker prepares it. Four frames from its first 10 minutes, 10 minutes of sound sent for speech, and a note saying so; a file over the size limit analysed from its start; the preview image when the start alone can't be read; a whole unreadable file still failing; the same creative told apart the same way however much of it arrived;
  - the steps of a job (`kick.test.ts`): step after step until the job is done, the wait a step asks for, stopping at once when a job is done, and when a quiet job counts as stopped;
  - the run button (`offer.test.ts`): **Analyse** or **Try again** on every batch at rest with ads left (collected and waiting, stopped part-way, Partial with failed ads, every ad left with an expired link), with what the line beside it says, and none while a job runs or once every ad is analysed;
  - Meta's links running out (`links.test.ts`): a batch's request for fresh links as it's kept beside what it asked Apify for, read back, moved on and ended, with nothing but the batch's own request ever sent to Apify; what the strip says while it's getting them; and when a link runs out, read from the link; the note an ad gets, with the day or what Meta's CDN answered, and never what to do (the batch says that once); 403, 404 and 410 told apart from any other failed fetch; which ads depend on their link (not an analysed, a prepared or an uploaded one); what the page is told of each ad; which of a batch's ads can't be analysed as they stand, however their failure was worded; and a job whose chain has stopped, as the schedule and the page tell it.
- The whole flow has been walked through with stand-ins for Apify, Jev, Groq, the writer and Meta's CDN:
  - find a page by name → collect → analyse → briefs → export;
  - the graph: hover, click, arrow keys and the list;
  - the looks' layouts: each look picked from its card and the page arranged as its preview is, at a desktop's, a laptop's, a tablet's and a phone's width; columns that end level; no two looks alike; nothing sticking out of the page; the look and its layout kept over a reload;
  - the graph's pictures: every creative a picture, a dot or counted underneath; a green or a grey edge; the small copies loaded; the tooltip, a click and the arrow keys; a pile reached with the pointer; a picture that won't load turned into a dot; a phone;
  - the clean view: the Exit button in the corner at the top and the foot of the page, pressed, Esc, C, `?clean=1`, Esc given first to the graph and to an ad's details, in a dark look and on a phone;
  - the ad archive: six by five, the range and its arrows, ticks, faded and failed ads, and following a pick;
  - the creators row: names without dates, pictures and initials, two batches of one creator, scrolling, opening a batch;
  - the looks: each one worn by both pages, every piece of text checked against what's behind it on every screen (a batch at work, an analysed batch, an empty collection, collecting, uploading, the graph, the window about an ad, the note at the bottom, the studio, a phone), and Light exactly as it was;
  - the look picker: the research page's cards against the studio's, in every look at desk, tablet and phone widths; a card picked by mouse, keyboard and touch; dark at once and from the server's first paint; what's saved; the two pages agreeing through links, the Back button, a second tab and an old link that names a look; a recording keeping its look and locking the studio's cards; the clean view hiding the cards on both pages; a batch's images in the studio's previews;
  - a batch of 1,000 ads with 6,608 labels: opening with every ad, its archive to the last page, its export, and a small batch beside it;
  - the page search: one lookup per pause, repeats free, no stale suggestions, a refused lookup, keywords and pasted links;
  - phone width;
  - a lost launch, then loading it by its run ID;
  - Collect again: an empty collection collected again in one press and the ads arriving, the same request and one more call to Apify, the failed batch replaced, a batch saved with the old one-line reason, where the button must not show, local times, the dark look and a phone;
  - stop and resume;
  - uploads;
  - the studio on real images: the studio playing on empty frames before any batch has been analysed; then the newest batch opening on its own, the look previews painted from the batch's creatives, the studio opening on every creator's images, one creator picked, each look and portrait, the clean view on the stage's own colour, a recording made from real images, a second batch of uploads started from the panel's choice, and both pooled in the studio;
  - a collection that found nothing running: the page opening the researched batch before it; the empty one still in the row, with "no running ads" under its name; its card reading "No ads are running on this page right now" in the page's ink with no red alert, labelled No running ads; the two links to Meta's Ad Library; when to doubt it and which run it was; Collect again still offered; a request narrowed to one country staying a collection error, in red, with "collection error" under its name; a dark look and a phone. The same through a collection itself (with the other ways one comes back empty): the stand-in for the Actor writes `ADS_NOT_FOUND`, the batch reads as nothing running, the row tells it from a blocked collection, the page opens a batch with ads in preference to it, and Collect again from its card starts one more collection under the same name;
  - stopped ads: the choice in the collect panel and what it says will come; a page's running and stopped ads collected in one request, each stopped ad with the day it stopped; the batch analysed, the page speaking of it in the past, and each format's share matching what's stored; the ads behind a pattern longest-run first; a stopped and a running ad as each is worded; the graph and its list; the export; stopped ads only; a batch with nothing running collected again with its stopped ads in one press, the same link widened and nothing else; a batch of running ads reading as it always did; stopped ads with no last day; a dark look and a phone;
  - a job that stood still: a batch whose job was "analysing", no step holding it and every link long run out, finished by the schedule with no page open, in a step or two, with nothing asked of Meta and nothing paid for, each waiting ad saying when its link ran out and the log saying it in two lines; the schedule leaving a finished batch alone; a batch nobody is watching analysed to the end by the schedule alone, the ads with expired links set aside before anything is fetched and the files Meta has taken down told by its answer; a collected batch showing how long its links last, its ready ads apart from its expired ones; and the card in every look;
  - fresh links in one press: a real collection of 50 ads, thirty of whose links then run out; the card saying what Get fresh links asks Meta for, what it costs and where the spend stops; pressed and then stopped, with one request gone to Apify, the batch's ads as they were and nothing left for a later job to pick up; pressed again and run to the end, the thirty analysed in the same batch, none added, the nineteen analysed before untouched, Apify's charge added to the batch's cost, and the log telling it in order; the one file Meta has taken down set aside again, its card saying fresh links were tried and offering a new collection instead; and a batch loaded by its Apify run ID offered a new collection;
  - a refused key;
  - a crashed step;
  - delete.
