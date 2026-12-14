# iMessage Wrapped

by Brian Lee

This turns your Messages history into a Spotify Wrapped-style story: a web page you tap through, plus images sized for an Instagram story.

Everything runs on your own Mac. Nothing is uploaded anywhere.

There are two ways to make yours:

- **On the website** (easiest): open the site, drop in two files, done. The analysis runs inside your browser tab, so your messages never leave your computer. See [How the website keeps your data private](#how-the-website-keeps-your-data-private).
- **On the command line**: run the Python script yourself. Instructions are below, under [Run it on your Mac](#run-it-on-your-mac-command-line).

Either way you need a Mac that has your iMessages on it (Messages signed in, synced with iCloud) and two files of your own:

| File | What it is |
|---|---|
| `chat.db` | your Messages history |
| `contacts.vcf` | your contacts, so names show instead of phone numbers (optional) |

# Run it on your Mac (command line)

**You need:**
- About 10 minutes
- Google Chrome (only for making the Instagram images)

You'll add the two files above to the project folder.

## Get the code

On this page, click **Code › Download ZIP**, then unzip it (it unzips as `imessage-wrapped-hosted-main`). Put the folder somewhere easy, like Documents. Or, if you use git:

```
git clone https://github.com/lee1903/imessage-wrapped-hosted.git
```

## Step 1: Copy your Messages file (chat.db) into the folder

1. Quit the Messages app (**Cmd+Q**). This makes sure your latest messages are saved into the file.
2. In Finder, choose **Go › Go to Folder…** from the menu bar (or press **Shift+Cmd+G**).
3. Paste this and press Return:
   ```
   ~/Library/Messages
   ```
4. Find the file named `chat.db`.
5. Hold the **Option** key and drag `chat.db` into the project folder. Holding Option makes a **copy**. Don't move the original: Messages needs it.

Check that the copied file is named exactly `chat.db` (not "chat copy.db").

> **Can't see the Library folder or chat.db?** Make sure you pasted the path exactly, including the `~` at the start.

## Step 2: Export your contacts (contacts.vcf) into the folder

1. Open the Contacts app.
2. Click **All Contacts** in the sidebar. (No sidebar? Choose **View › Show Groups**.)
3. Click any contact, then press **Cmd+A** to select everyone.
4. Choose **File › Export › Export vCard…**
5. Save it into the project folder and name it `contacts.vcf`.

You can skip this step. If you do, people show up as phone numbers.

Your folder should now contain `chat.db` and `contacts.vcf` alongside the scripts.

## Step 3: Open Terminal in the folder

1. Open Terminal (**Applications › Utilities › Terminal**, or press **Cmd+Space** and type Terminal).
2. Type `cd ` (with a space after it), drag the project folder from Finder into the Terminal window, and press Return.

## Step 4: Build your Wrapped

Paste:

```
python3 wrapped.py
```

It finds `chat.db` and `contacts.vcf` in the folder on its own and takes a few seconds. The first line it prints should say something like `contacts: 1061 phone/email keys`. If it says `no contacts.vcf found`, the contacts file isn't in the folder or has a different name.

> **A pop-up asks you to install "command line developer tools"?** Click Install and let it finish, then run the command again. Your Mac needs this once to run Python.

When it finishes, open the page:

```
open wrapped_2026.html
```

Tap the right side of the slide (or press the right arrow key) to go forward, and the left side to go back. The **Data** button shows every stat as a table.

---

## 🎉 You're done!!!!!

---

## Step 5 (optional): Make the Instagram story images

This needs Google Chrome installed in your Applications folder.

Install the one image library it uses (one time only):

```
pip3 install pillow
```

> **Error saying "externally-managed-environment"?** Use this instead:
> ```
> python3 -m pip install --user --break-system-packages pillow
> ```

Then:

```
python3 export.py
```

This creates a `story` folder with one image per slide (up to 15), `01.png`, `02.png` and so on, each at 1080×1920, ready to post. Each slide sits on a blurred background in its own colors. The plain full-screen versions are in `story/flat/`.

AirDrop the ones you want to your phone and post them.

**Extra options:**

| Command | What it does |
|---|---|
| `python3 export.py --slides 1,2,9` | only make some slides |
| `python3 export.py --card 0.88` | make the slide card bigger |
| `python3 export.py --blur 90` | make the background blurrier |

## What the stats mean

- Tapbacks (hearts, haha, etc.) don't count as messages.
- **Top people** only counts one-on-one chats. Group chats are ranked separately.
- **Reply time** is the typical (median) gap before someone answers in a one-on-one chat. Gaps over 12 hours count as a new conversation, not a slow reply.
- **Left on read:** you read their last message and sent nothing back, not even a tapback, for at least a day.
- **Haha awards** count haha tapbacks and 😂/🤣 reactions, minus any you took back. "Funniest" = whose messages you laughed at most. "Biggest fans" = who laughed at yours most. Group chats are included.
- **Latest-night texter** = most messages sent to you between midnight and 5am.

By default it covers this year. For a different year:

```
python3 wrapped.py --year 2025
```

That writes `wrapped_2025.html`. Add `--tz America/New_York` to count days in a time zone other than your Mac's.

# The website

The site is plain static files: HTML, JavaScript, and [Pyodide](https://pyodide.org) (Python compiled to WebAssembly), all served from the same place. The same Python code as the command line (`imwrapped/`) runs in a Web Worker in the visitor's browser.

## How the website keeps your data private

- **No server sees your files.** The page reads `chat.db` with Pyodide's WORKERFS, which reads slices of the file on demand (a multi-gigabyte file is never copied into memory). SQLite opens it with `?mode=ro&immutable=1`: read-only, no locks, no journal.
- **Everything loads before you pick files.** Pyodide, the Python package, the time-zone data and the report page are all fetched when the page opens. After that the page makes no requests. `tests/web/site.spec.js` checks this: it records every request from the page, the report frame and the worker, and fails if any is made after the files are chosen.
- **A strict Content Security Policy** (in `web/_headers`, and as a `<meta>` tag):
  ```
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:;
  style-src 'self' 'unsafe-inline'; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'
  ```
  `'wasm-unsafe-eval'` is what WebAssembly needs; Pyodide needs no `'unsafe-eval'`. `connect-src 'self'` means the page can't send data to any other site.
- **It works offline.** Once the page says *Ready*, you can turn off Wi-Fi and it still works.
- **The report is self-contained.** *Download HTML* saves a single file with the stats, fonts and code inlined. It makes no requests either.
- **Only totals come out.** The report contains counts and names. The only message text in it is the three lines behind the "Funniest people" award.

## Develop locally

You need Node.js 20 or newer, and Python 3.9+ for the tests.

```
npm install          # Pyodide and Playwright
npm run build        # builds the site into dist/
npm run serve        # http://localhost:8080, with the same headers as production
```

`npm run build` copies `web/`, the `imwrapped/` package, and Pyodide from `node_modules/pyodide` into `dist/`. The first build downloads the `tzdata` wheel (time zones) from the Pyodide CDN into `vendor/` and checks its SHA-256 against `pyodide-lock.json`.

| Path | What it is |
|---|---|
| `imwrapped/stats.py` | reads chat.db and computes the stats (`compute_stats`) |
| `imwrapped/contacts.py` | reads the contacts `.vcf` |
| `imwrapped/render.py` | turns the stats into one self-contained HTML file (`render_html`) |
| `imwrapped/report/` | the story's HTML, CSS and JavaScript, including PNG and zip export |
| `web/` | the site: landing page, `app.js`, the Pyodide worker, `_headers` |
| `wrapped.py`, `render.py`, `export.py` | the command line |

From Python, `imwrapped.build_wrapped("chat.db", "contacts.vcf")` returns the report HTML.

## Tests

```
python3 -m pip install pytest
npx playwright install chromium webkit    # once
npm test
```

- `npm run test:py` runs `tests/test_wrapped.py` against a made-up `chat.db` and `contacts.vcf` that `tests/fixture.py` generates. No real data is in the repo.
- `npm run test:web` builds the site and runs Playwright in Chromium and WebKit. It checks that nothing is requested after files are picked, that there are no CSP violations, that it works offline, that the HTML and PNG/zip downloads work, the error messages, and the phone message.
- Firefox is tested by hand (Playwright's Firefox doesn't launch on recent macOS versions).

To time a real file: `npm run build && npm run bench -- ~/Desktop/chat.db ~/Desktop/contacts.vcf --browser chromium` (or `webkit`).

## Deploy

The build output, `dist/`, is static. Use a host that supports custom headers, so the Content Security Policy also covers the Web Worker. A `<meta>` CSP doesn't apply to workers.

**Netlify:** [![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/lee1903/imessage-wrapped-hosted)
`netlify.toml` sets everything up, and Netlify reads `dist/_headers`.

**Cloudflare Pages:** Create a project from this repo with:
- Build command: `npm run build`
- Build output directory: `dist`
- Environment variable: `NODE_VERSION` = `22`

Cloudflare reads `dist/_headers`.

**GitHub Pages** can't send custom headers, so only the `<meta>` CSP applies. That copy protects the page and the report, but not the Web Worker that runs Python. The site works, but use Netlify or Cloudflare Pages if you want the full policy.
