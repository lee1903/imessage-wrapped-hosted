#!/usr/bin/env python3
"""Re-render a saved stats JSON into the self-contained HTML report.

Usage: python3 render.py [wrapped_2026.json] [wrapped_2026.html]
"""
import json
import os
import sys

from imwrapped import render_html


def render(json_path, html_path):
    with open(json_path, encoding="utf-8") as f:
        stats = json.load(f)
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(render_html(stats))
    print(f"wrote {html_path}", file=sys.stderr)


if __name__ == "__main__":
    src = sys.argv[1] if len(sys.argv) > 1 else "wrapped_2026.json"
    render(src, sys.argv[2] if len(sys.argv) > 2 else os.path.splitext(src)[0] + ".html")
