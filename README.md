# iMessage Wrapped

A Spotify Wrapped-style story of your year in iMessage: who you text the most, when you're up at 2am, who makes you laugh, your texts that landed hardest, and who you leave on read. You tap through it like an Instagram story and can save every slide as an image to post.

There are two ways to make yours, and in both your messages never leave your computer:

- **[On the website](#make-yours):** drop in two files and it runs inside your browser tab. Easiest.
- **[On your own Mac](#run-it-on-your-own-mac):** download this project and run one command. No website involved at all, for maximum privacy.

## Make yours

You need a Mac that has your iMessages on it (Messages signed in, synced with iCloud) and a recent desktop browser: Chrome, Safari 16 or later, Firefox or Edge. It takes about two minutes. On a phone, the site asks you to open it on your Mac, because that's where your messages file lives.

Open **[imessage-wrapped-hosted.vercel.app](https://imessage-wrapped-hosted.vercel.app)** and follow the two steps on the page:

1. **Add your messages file.** Quit Messages (**Cmd+Q**). In Finder, choose **Go › Go to Folder…** (**Shift+Cmd+G**), type `~/Library/Messages` and press Return. Copy `chat.db` to your Desktop, then drag that copy onto the box under step 1.
2. **Add your contacts.** In Contacts, click **All Contacts**, press **Cmd+A**, choose **File › Export › Export vCard…** and save it to your Desktop. Drag the `.vcf` onto the box under step 2.

Pick the year and click **Make my Wrapped**. A large history (1.6 GB) takes about 10 seconds in Chrome and about 20 in Safari.

Your story appears on the page. Click or use the arrow keys to move through it, and **Data** shows every stat as a table. Then:

| Button | What you get |
|---|---|
| **Download HTML** | the whole story as one file that works offline, so you can open it on your phone |
| **Download slides (.zip)** | every slide as a 1080×1920 PNG on a blurred background, ready for an Instagram story |
| **Save PNG** (on the story) | just the slide you're looking at |

**Group chat Wrapped:** your top 5 group chats each get their own story: who talks the most, the longest monologue, everyone's signature word, who's funniest. Pick one from the last slide, or from the buttons above the story. The download buttons save whichever story is open, and a group chat's HTML file contains only that chat, so you can send it to the group.

---

## 🎉 You're done!!!!!

---

## Run it on your own Mac

Rather not use a website at all? Run the same code yourself. It needs only the Python that comes with your Mac: nothing else to install, and nothing goes online.

### 1. Get the code

On this page, click **Code › Download ZIP** and unzip it (you'll get a folder called `imessage-wrapped-hosted-main`). Put it somewhere easy, like Documents. Or, with git:

```
git clone https://github.com/lee1903/imessage-wrapped-hosted.git
```

### 2. Copy your messages file (chat.db) into the folder

1. Quit Messages (**Cmd+Q**), so your latest messages are saved into the file.
2. In Finder, choose **Go › Go to Folder…** (**Shift+Cmd+G**), paste `~/Library/Messages` and press Return.
3. Hold **Option** and drag `chat.db` into the project folder. Holding Option makes a **copy**; don't move the original, Messages needs it.

Check that the copy is named exactly `chat.db` (not "chat copy.db").

### 3. Export your contacts into the folder

1. Open Contacts and click **All Contacts** in the sidebar. (No sidebar? Choose **View › Show Groups**.)
2. Click any contact, then press **Cmd+A** to select everyone.
3. Choose **File › Export › Export vCard…**, save it into the project folder, and name it `contacts.vcf`.

### 4. Run it

1. Open Terminal (press **Cmd+Space** and type Terminal).
2. Type `cd ` (with a space), drag the project folder into the Terminal window, and press Return.
3. Paste this and press Return:
   ```
   python3 wrapped.py
   ```
   It takes a few seconds. If it prints `no contacts.vcf found`, the contacts file isn't in the folder or has a different name.
4. Open your story:
   ```
   open wrapped_2026.html
   ```

> **A pop-up asks you to install "command line developer tools"?** Click Install, let it finish, and run the command again. Your Mac needs this once to run Python.

Tap or use the arrow keys to move through the story. In the top corner:

| Button | What you get |
|---|---|
| **All slides** | every slide as a 1080×1920 PNG in a zip, ready for an Instagram story |
| **Save PNG** | just the slide you're looking at |
| **Data** | every stat as a table |

The last slide opens the **group chat Wrapped** for any of your top 5 group chats. While one is open, the buttons save that chat's slides.

`wrapped_2026.html` is a single file that works offline, so you can AirDrop it to your phone too.

**Options:**

| Command | What it does |
|---|---|
| `python3 wrapped.py --year 2025` | a different year (writes `wrapped_2025.html`) |
| `python3 wrapped.py --tz America/New_York` | count days in another time zone |
| `python3 wrapped.py --db ~/Desktop/chat.db --contacts ~/Desktop/contacts.vcf` | use files from somewhere else |

There's also `export.py`, an older way to make the images from the command line. It needs Google Chrome and `pip3 install pillow`, and takes `--slides 1,2,9`, `--card 0.88` and `--blur 90`. The **All slides** button does the same thing without either.

## What the stats mean

- Tapbacks (hearts, haha, etc.) don't count as messages.
- **Top people** only counts one-on-one chats. Group chats are ranked separately.
- **Reply time** is the typical (median) gap before someone answers in a one-on-one chat. Gaps over 12 hours count as a new conversation, not a slow reply.
- **Left on read:** you read their last message and sent nothing back, not even a tapback, for at least a day.
- **Haha awards** count haha tapbacks and 😂/🤣 reactions, minus any you took back, plus "Laughed at…" messages from Android friends. "Funniest" = whose messages you laughed at most. "Biggest fans" = who laughed at yours most. Group chats are included.
- **Latest-night texter** = most messages sent to you between midnight and 5am.
- **Greatest hits** = your own text with the most laugh reactions (haha, 😂/🤣, and Android "Laughed at…") and your text with the most heart reactions (❤️ tapbacks and ❤️ emoji reactions). Each person counts once per message, reactions taken back don't count, and ties go to the earliest message. The **Data** table also lists the tied ones (up to 10 of each kind). Only texts from that year count, and photos without text are skipped.
- **Group chat Wrapped** counts everyone in the chat, not just you. Reply time is the typical gap between someone else's message and a person's next one. Reply time, message length and the haha rates only rank people who sent at least a quarter of an even share of the messages. A monologue ends when someone else texts or after a 2-hour pause. A signature word (or emoji) is one a person uses at least 5 times more than the rest of the chat does. You appear under your own name if your contact card is in the contacts file, otherwise as "You".
- **Quoted messages:** the report file contains the texts shown on its slides, plus any of your own messages listed in the **Data** table because they tied for most reactions. For each of the top 5 group chats, that's one text from each of its 3 funniest people and the start of its longest message. Keep that in mind before you send your main HTML file to someone.
- Days and hours use your computer's time zone. Slides without enough data (say, no group chats) are left out.

## How your data stays private

- **No server sees your files.** The site is a folder of static files. Your files are opened by Python running inside the tab (via WebAssembly), in a Web Worker. It reads `chat.db` in place with Pyodide's WORKERFS, a slice at a time, so even a multi-gigabyte file is never copied into memory. SQLite opens it read-only (`?mode=ro&immutable=1`).
- **Everything loads before you pick files.** Python, the time-zone data and the report page are all fetched when the page opens. After that the page makes no requests at all. A browser test checks this on every run: it records every request from the page, the report frame and the worker, and fails if there is one after the files are chosen.
- **The browser enforces it.** A strict Content Security Policy (in `web/_headers`, and as a `<meta>` tag) only lets the page talk to the site it came from:
  ```
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:;
  style-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'
  ```
  `'wasm-unsafe-eval'` is what WebAssembly needs; Pyodide needs no `'unsafe-eval'`.
- **Try it offline.** Once the badge at the top says *Ready*, turn off Wi-Fi. It still works.

## How it works

The same Python code (`imwrapped/`) powers both the website and the command line:

| Path | What it is |
|---|---|
| `imwrapped/stats.py` | reads `chat.db` and computes the stats (`compute_stats`) |
| `imwrapped/groups.py` | computes each top group chat's own Wrapped |
| `imwrapped/contacts.py` | reads the contacts `.vcf` |
| `imwrapped/render.py` | turns the stats into one self-contained HTML file (`render_html`) |
| `imwrapped/report/` | the story's HTML, CSS and JavaScript, including the PNG and zip export |
| `web/` | the site: `index.html`, `app.js` (page logic), `worker.js` (runs Python), `_headers` |
| `vercel.json`, `netlify.toml` | hosting config |
| `scripts/` | `build.mjs`, `serve.mjs` (local server with production headers), `headers.mjs`, `bench.mjs`, `previews.mjs`, `favicons.mjs` (`npm run favicons` redraws the site icon) |
| `web/img/` | the sample slides on the landing page, made from invented data in `scripts/preview_data.py` (`npm run previews` redraws them) |
| `tests/` | Python tests, synthetic fixtures, Playwright browser tests |
| `wrapped.py`, `render.py`, `export.py` | the command line |

The site runs [Pyodide](https://pyodide.org) 314 (Python 3.14), self-hosted. Slide images are drawn by the browser itself (the slide's HTML inside an SVG, painted onto a canvas), with no image libraries.

## Develop locally

You need Node.js 20 or newer, and Python 3.9+ for the tests.

```
npm install          # Pyodide and Playwright
npm run build        # builds the site into dist/
npm run serve        # http://localhost:8080, with the same headers as production
```

`npm run build` copies `web/`, the `imwrapped/` package and Pyodide (from `node_modules/pyodide`) into `dist/`. The first build also downloads the `tzdata` wheel (time zones) from the Pyodide CDN into `vendor/` and checks its SHA-256 against `pyodide-lock.json`.

## Tests

```
python3 -m pip install pytest
npx playwright install chromium webkit    # once
npm test
```

- `npm run test:py` runs `tests/test_wrapped.py` against a made-up `chat.db` and `contacts.vcf` that `tests/fixture.py` generates. No real data is in the repo.
- `npm run test:web` builds the site and runs Playwright in Chromium and WebKit. It checks:
  - nothing is requested after the files are picked;
  - there are no CSP violations;
  - it works offline;
  - the HTML, PNG and zip downloads work;
  - drag and drop works;
  - the error messages and the phone message show.
- Firefox is tested by hand (Playwright's Firefox doesn't launch on recent macOS versions).

To run the browser tests against a deployed site instead of a local build: `BASE_URL=https://imessage-wrapped-hosted.vercel.app npx playwright test`.

To time a real file: `npm run build && npm run bench -- ~/Desktop/chat.db ~/Desktop/contacts.vcf --browser chromium` (or `webkit`). It reports run time and browser memory.

## Deploy

The build output, `dist/`, is static. Use a host that supports custom headers (Vercel, Netlify or Cloudflare Pages), so the Content Security Policy also covers the Web Worker. A `<meta>` CSP doesn't apply to workers.

**Vercel:** [![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Flee1903%2Fimessage-wrapped-hosted)
Import the repo, and `vercel.json` sets the build (`npm run build` into `dist/`) and the headers. No settings to change. Once the project is connected to GitHub, every push to `main` deploys. From the command line:
```
npx vercel          # preview deployment
npx vercel --prod   # production
```
Vercel doesn't read `_headers`, so `vercel.json` has its own copy of the headers. `npm run build` fails if the two don't match. `.vercelignore` keeps any `chat.db`, contacts or reports in your folder from being uploaded by the CLI.

**Visitor counts:** the page loads [Vercel Web Analytics](https://vercel.com/docs/analytics) (`/_vercel/insights/script.js`), which counts page views without cookies. Turn it on in the Vercel project's **Analytics** tab. It sends one request when the page loads, before any files are chosen, and in-page links don't change the URL, so it never sends more. On other hosts the script is missing and nothing happens.

**Netlify:** [![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/lee1903/imessage-wrapped-hosted)
`netlify.toml` sets everything up, and Netlify reads `dist/_headers`.

**Cloudflare Pages:** Create a project from this repo with:
- Build command: `npm run build`
- Build output directory: `dist`
- Environment variable: `NODE_VERSION` = `22`

Cloudflare reads `dist/_headers`.

**GitHub Pages** can't send custom headers, so only the `<meta>` CSP applies. That copy protects the page and the report, but not the Web Worker that runs Python. The site works, but use Vercel, Netlify or Cloudflare Pages if you want the full policy.
