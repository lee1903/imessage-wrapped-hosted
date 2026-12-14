#!/usr/bin/env python3
"""iMessage Wrapped from the command line.

Usage: python3 wrapped.py [--db chat.db] [--contacts contacts.vcf ...] [--year 2026] [--tz America/New_York]

Writes wrapped_<year>.json (the stats) and wrapped_<year>.html (the self-contained report).
Only aggregates are written, plus the three messages behind the top-3 "Funniest people".
"""
import argparse
import json
import os
import sys

from imwrapped import WrappedError, compute_stats, render_html


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--db", default="chat.db", help="copy of ~/Library/Messages/chat.db (default: ./chat.db)")
    ap.add_argument("--contacts", nargs="*", default=None,
                    help="contacts .vcf export(s) or AddressBook .abcddb (default: ./contacts.vcf if present)")
    ap.add_argument("--year", type=int, default=None, help="year to summarize (default: this year)")
    ap.add_argument("--tz", default=None, help="IANA time zone, e.g. America/New_York (default: this computer's)")
    ap.add_argument("--out", default=None, help="stats JSON path (default: wrapped_<year>.json)")
    args = ap.parse_args(argv)

    contacts = args.contacts
    if contacts is None:
        contacts = [p for p in ("contacts.vcf",) if os.path.exists(p)]
        if not contacts:
            print("note: no contacts.vcf found; people will show as phone numbers", file=sys.stderr)

    def progress(stage, done=None, total=None):
        if stage == "reading" and done == total:
            print(f"read {total:,} rows", file=sys.stderr)

    try:
        stats = compute_stats(args.db, None, year=args.year, tz=args.tz, progress=progress,
                              extra_contacts=contacts)
    except WrappedError as e:
        sys.exit(f"error: {e}")
    print(f"contacts: {'loaded' if stats['contacts_loaded'] else 'none'}; "
          f"messages: {stats['totals']['messages']:,}", file=sys.stderr)

    out = args.out or f"wrapped_{stats['year']}.json"
    with open(out, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=1)
    html_path = os.path.splitext(out)[0] + ".html"
    with open(html_path, "w", encoding="utf-8") as f:
        f.write(render_html(stats))
    print(f"wrote {out} and {html_path}", file=sys.stderr)


if __name__ == "__main__":
    main()
