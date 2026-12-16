"""Turn a stats dict into one self-contained HTML file (no external requests)."""
import base64
import html
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_FILES = {"latin": "BricolageGrotesque-latin.woff2", "ext": "BricolageGrotesque-latin-ext.woff2"}


def _read(*parts, mode="r"):
    with open(os.path.join(HERE, *parts), mode, **({} if "b" in mode else {"encoding": "utf-8"})) as f:
        return f.read()


def _script_safe(s):
    """Text that is safe inside an inline <script> element."""
    return s.replace("</", "<\\/").replace("<!--", "<\\!--")


def render_html(stats, fonts_dir=None):
    """Return the Wrapped report as a single HTML string with its data, code, styles and fonts inlined.

    `stats` is compute_stats' result, or one item of its "group_wrapped" for a report about just that chat.
    """
    fonts_dir = fonts_dir or os.path.join(HERE, "fonts")
    fonts = {}
    for key, name in FONT_FILES.items():
        p = os.path.join(fonts_dir, name)
        if os.path.exists(p):
            with open(p, "rb") as f:
                fonts[key] = base64.b64encode(f.read()).decode()
    css = _read("report", "report.css")
    body = _read("report", "body.html")
    js = _read("report", "report.js")
    title = f"{int(stats['year'])} iMessage Wrapped"
    if stats.get("kind") == "group":
        title = f"{html.escape(stats['name'])} · {title}"
    data = json.dumps(stats, ensure_ascii=False)
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#141127">
<title>{title}</title>
<style>
{css}</style></head>
<body>
{body}<script>window.__WRAPPED_DATA__={_script_safe(data)};window.__WRAPPED_FONTS__={json.dumps(fonts)};</script>
<script>
{_script_safe(js)}</script>
</body></html>
"""
