"""iMessage Wrapped: turn a macOS Messages database into a Spotify Wrapped-style story.

    from imwrapped import build_wrapped
    html = build_wrapped("chat.db", "contacts.vcf")

The same code runs on the command line (wrapped.py) and in the browser (Pyodide).
"""
from .render import render_html
from .stats import WrappedError, compute_stats

__all__ = ["build_wrapped", "compute_stats", "render_html", "WrappedError"]


def build_wrapped(db_path, vcf_path=None, **kwargs):
    """Return the self-contained Wrapped HTML report for a chat.db (and optional contacts .vcf).

    Keyword arguments are passed to compute_stats: year, tz, progress, immutable.
    """
    return render_html(compute_stats(db_path, vcf_path, **kwargs))
