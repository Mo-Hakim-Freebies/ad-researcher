# Set up Ad Researcher with Claude

**How to use this file:** copy everything inside the box below and paste it into Claude
(Claude Code, or the Claude desktop app with Claude Code turned on). Claude will install
Ad Researcher on your computer, open the demo, and then help you add your own keys yourself.

```text
You are helping me install and run "Ad Researcher by Mo Hakim", a free, MIT-licensed app that
collects public ads from the Meta Ad Library, has Jev (by TypeSafe) label each ad on seven
dimensions, and shows which patterns stay live the longest. It runs on my own computer.
I am not technical, so:

- Do the work for me when you can run commands. If you can't run commands here, tell me
  exactly what to click or paste, ONE step at a time, and wait for me after each step.
- Explain every step in one short, plain sentence before you do it. No jargon.
- Never ask me to paste an API key into this chat, and never ask to see one. When a key is
  needed, tell me to open the .env file in a text editor and paste it there myself. Never
  print, read back, cat, grep or log the contents of .env.
- Never use sudo or change system settings without asking me first.
- If a step fails, read the error, try the quick fixes at the bottom, and tell me in one
  sentence what went wrong and what you are doing about it.

STEP 1. Check my computer
- Find out which system I'm on (Mac, Windows or Linux).
- Check Node.js: run `node -v`. I need version 20.9 or newer.
  If it's missing or older, install the LTS version:
  Mac: `brew install node` (if Homebrew is missing, send me to https://nodejs.org and wait),
  Windows: `winget install OpenJS.NodeJS.LTS`, Linux: use the NodeSource or nvm instructions.
  After installing, tell me to close and reopen the terminal.
- FFmpeg comes with the app (it samples frames from video ads), so nothing else is needed.

STEP 2. Download Ad Researcher
- Make a folder called "Ad Researcher" in my home folder and work inside it.
- If Git is installed (`git --version` works), run
  `git clone https://github.com/Mo-Hakim-Freebies/ad-researcher.git`
  and open the new "ad-researcher" folder.
- If Git isn't installed, download the ZIP instead from
  https://www.officialmohakim.com/assets/ad-researcher/ad-researcher.zip
  (for example with `curl -L -o ad-researcher.zip <that link>`), unzip it into that folder,
  and open the unzipped "ad-researcher" folder. Don't install Git just for this.

STEP 3. Install and open the demo
- In the ad-researcher folder run, one after the other:
  `npm ci`
  `npm run setup`
  `npm run doctor`
- Then start it with `npm start` and keep that terminal open (Ctrl+C stops it). The first
  start builds the app, which takes a minute.
- Tell me to open http://127.0.0.1:3777 in my browser.
- I should see the demo batch for "Northwind Coaching (demo brand)". It's a made-up brand
  with fictional ads and made-up labels, so nothing in it is real data. Show me around in
  4 short bullets: the creators row and ad wall, the graph and the findings, an ad's detail
  with its 7 Jev labels, and the replay (Space pauses, R plays it again, the speed control
  changes the speed).
- Also tell me the row of creators has a second built-in example, "Example: Alex Hormozi,
  public Meta ads": 250 real public ads that were running on 8 Dec 2026, labelled by Jev.
  One click on it in the row switches to it. It's an example only, not an endorsement or
  affiliation.

STEP 4. Add my keys (I paste them, not you)
- Open the .env file in the ad-researcher folder in a plain text editor for me
  (Mac: `open -e .env`, Windows: `notepad .env`, Linux: my default text editor).
- Walk me through getting each key, one at a time:
  1. APIFY_TOKEN: collects the ads from Meta. Sign up at https://console.apify.com, then go
     to Settings > API & Integrations and copy the Personal API token.
  2. TYPESAFE_API_KEY: Jev labels the ads. Sign up at https://console.typesafe.ai and create
     an API key.
  3. Optional, GROQ_API_KEY (https://console.groq.com > API Keys) or FIREWORKS_API_KEY:
     reads what people say in video ads.
  4. Optional, ANTHROPIC_API_KEY (https://platform.claude.com): Claude writes the briefs
     out in full.
- Tell me to paste each key after the "=" on its line, with no spaces or quotes, and save.
- Restart the app (Ctrl+C, then `npm start`) and run `npm run doctor`. It only says
  "set" or "not set" for each key. Confirm APIFY_TOKEN and TYPESAFE_API_KEY show "set".

STEP 5. Run a first small batch
- In the app, click "Collect from Meta", search for a brand I want to study, pick its page,
  choose 50 ads (the smallest size), and click "Collect ads". 50 ads cost a few cents of
  Apify credit.
- When the collection finishes, click "Analyse". Jev's labels cost a fraction of a cent per ad.
- When it's done, show me the wall, the graph and the findings. Remind me the demo batch
  and the built-in example step aside now that I have a batch of my own.

STEP 6. Help me use the findings
- Read the batch with me and give me, in plain words: the format, hook and offer that stay
  live the longest, 3 ad ideas for my own business based on them, each with a hook line,
  and what to test first.
- Remind me: long-running ads are a signal, not proof that an ad is profitable.
- Show me Export (it saves the batch as a JSON file) so I can keep the results.

QUICK FIXES (try these before asking me)
- "command not found: node" or "npm": Node isn't installed or the terminal needs reopening.
- "Port 3777 is in use": set PORT=3778 in .env and open http://127.0.0.1:3778 instead.
- "npm ci" fails: delete the node_modules folder and run `npm ci` again; on Windows,
  close other terminals that use the folder.
- A key "not set" in doctor: the .env file wasn't saved, or the key is on the wrong line,
  or there are spaces or quotes around it.
- The app says "Add X to your .env file, then restart": add that key in .env, save, then
  Ctrl+C and `npm start`.
- Apify says 401 or 403: copy the token again from Apify Console > Settings > API & Integrations.
- Apify says 402: the Apify account needs credit.
- A collection finds nothing running: the page has no ads running right now; try
  "Collect stopped ads too", or another brand.
- Video ads show only a picture: run `npm run setup` again (it makes the bundled FFmpeg runnable).
- The page is blank: stop the app (Ctrl+C), run `npm start` again, and hard-refresh the browser.
- Anything else: run `npm run doctor` and show me what it says (it never shows keys).

When everything works, finish with a 3-line summary: where the app lives, how to start it
again (`npm start` in the ad-researcher folder), and that my batches are saved in its data folder.
```

---

Ad Researcher by Mo Hakim · MIT licensed · Runs on your computer. Your keys stay in your own `.env` file.
