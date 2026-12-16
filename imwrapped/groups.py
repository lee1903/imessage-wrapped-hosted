"""Statistics for one group chat's own Wrapped: who talks, who's funny, who replies fastest.

Works on the messages and reactions compute_stats has already read, so it needs no extra database
access. The text it returns per group is limited to the messages behind its top-3 "Funniest people"
and its longest message (shortened).
"""
import re
from collections import Counter, defaultdict
from datetime import timedelta
from math import log

MONOLOGUE_PAUSE = 2 * 3600   # a longer pause ends a run of texts in a row
LONGEST_TEXT_MAX = 220       # characters of the longest message included in the report
SIG_MIN_LIFT = 5             # a signature word or emoji is used at least this many times more than by the others
SIG_MIN_WORD, SIG_MIN_EMOJI = 5, 3

URL_RE = re.compile(r"https?://\S+|www\.\S+", re.I)
WORD_RE = re.compile(r"[^\W\d_](?:[^\W\d_]|['’](?=[^\W\d_]))+")
ANDROID_REACTION_RE = re.compile(r"^(?:Loved|Liked|Disliked|Emphasized|Questioned|Reacted .{1,12} to) [“\"]")
FILLER = {"k": "k", "kk": "k", "ok": "ok", "okay": "ok", "lol": "lol"}


def _runs(posts, author):
    """Split messages into runs of consecutive texts by one person (with no long pauses)."""
    run = []
    for m in posts:
        if run and (author(m) != author(run[-1]) or (m["t"] - run[-1]["t"]).total_seconds() > MONOLOGUE_PAUSE):
            yield run
            run = []
        run.append(m)
    if run:
        yield run


def _signatures(by_person, min_n):
    """The token each person uses far more than everyone else does, in by_person's order."""
    everyone = Counter()
    for c in by_person.values():
        everyone.update(c)
    total = sum(everyone.values())
    out = []
    for p, c in by_person.items():
        mine = sum(c.values()); theirs = total - mine
        if not mine or not theirs:
            continue
        best = None
        for tok, n in c.items():
            if n < min_n:
                continue
            others = everyone[tok] - n
            lift = (n / mine) / ((others + 0.5) / theirs)
            score = n * log(lift) if lift >= SIG_MIN_LIFT else 0
            if score and (best is None or score > best[0]):
                best = (score, tok, n, others, lift)
        if best:
            out.append({"name": p, "token": best[1], "n": best[2], "others": best[3], "lift": round(best[4], 1)})
    return out


def group_stats(name, msgs, reactions, haha_edges, me, year, generated, emojis, median, tap_label, reply_max_gap):
    """Return a JSON-serializable dict for one group chat.

    msgs        the group's messages, oldest first
    reactions   the group's tapback rows (adds and removals)
    haha_edges  (reactor, original message) pairs left after removals; reactor None = me
    me          what to call the person whose chat.db this is
    """
    def author(m):
        return me if m["me"] else m["who"]

    posts = [m for m in msgs if author(m)]
    total = len(msgs)

    # ------------------------------------------------------------ who talks, and when
    count = Counter(); first = {}
    by_month = [0] * 12; by_wd = [0] * 7; by_hour = [0] * 24
    heat = [[0] * 24 for _ in range(7)]
    by_day = Counter(); night = Counter()
    for m in msgs:
        t = m["t"]
        by_month[t.month - 1] += 1; by_wd[t.weekday()] += 1; by_hour[t.hour] += 1
        heat[t.weekday()][t.hour] += 1; by_day[t.date()] += 1
    for m in posts:
        p = author(m)
        count[p] += 1; first.setdefault(p, m["t"].date().isoformat())
        if m["t"].hour < 5:
            night[p] += 1
    people = [p for p, _ in count.most_common()]
    # Averages (reply time, message length) only rank people who take part: a quarter of an even share.
    min_part = round(total / max(1, len(people)) / 4)

    days = sorted(by_day)
    best, run, start, span = 1, 1, days[0], (days[0], days[0])
    for a, b in zip(days, days[1:]):
        if b - a == timedelta(days=1):
            run += 1
        else:
            run, start = 1, b
        if run > best:
            best, span = run, (start, b)

    # ------------------------------------------------------------ reply time
    gaps = defaultdict(list)
    for a, b in zip(posts, posts[1:]):
        if author(a) != author(b):
            g = (b["t"] - a["t"]).total_seconds()
            if 0 <= g <= reply_max_gap:
                gaps[author(b)].append(g)
    reply = [{"name": p, "median_s": median(g), "n": len(g)} for p, g in gaps.items() if count[p] >= min_part]
    reply.sort(key=lambda r: r["median_s"])

    # ------------------------------------------------------------ texts in a row
    runs = [(author(r[0]), r) for r in _runs(posts, author)]
    longest_runs = sorted(runs, key=lambda x: -len(x[1]))[:5]
    multi = Counter(p for p, r in runs if len(r) >= 3)

    # ------------------------------------------------------------ what they say
    n_words = defaultdict(list); longest = None
    filler = defaultdict(Counter)
    emo = Counter(); emo_by = {p: Counter() for p in people}; words_by = {p: Counter() for p in people}
    for m in posts:
        text = m["text"]
        if not text:
            continue
        p = author(m)
        es = emojis(text)
        emo.update(es); emo_by[p].update(es)
        if ANDROID_REACTION_RE.match(text):
            continue  # a reaction sent as a text by Android, quoting someone else
        n = len(text.split())
        n_words[p].append(n)
        if longest is None or n > longest[0]:
            longest = (n, p, m)
        f = FILLER.get(text.lower().strip(" .!?,~"))
        if f:
            filler[p][f] += 1
        # Once per message, so one "no no no no no" doesn't decide anyone's word.
        words_by[p].update({w.lower().replace("’", "'") for w in WORD_RE.findall(URL_RE.sub(" ", text)) if len(w) > 2})
    lengths = [{"name": p, "avg_words": round(sum(ns) / len(ns), 1), "n": len(ns)}
               for p, ns in n_words.items() if count[p] >= min_part]
    lengths.sort(key=lambda r: -r["avg_words"])
    longest_msg = None
    if longest:
        n, p, m = longest
        text = m["text"]
        if len(text) > LONGEST_TEXT_MAX:
            text = text[:LONGEST_TEXT_MAX - 1].rstrip() + "…"
        longest_msg = {"name": p, "words": n, "date": m["t"].date().isoformat(), "text": text}
    fillers = [{"name": p, "n": sum(c.values()), "k": c["k"], "ok": c["ok"], "lol": c["lol"],
                "rate": round(100 * sum(c.values()) / count[p], 1)} for p, c in filler.items()]
    fillers.sort(key=lambda r: -r["n"])

    # ------------------------------------------------------------ tapbacks
    taps = Counter(); givers = Counter()
    for r in reactions:
        if r["type"] < 3000:
            taps[tap_label(r)] += 1
            p = author(r)
            if p:
                givers[p] += 1

    # ------------------------------------------------------------ hahas, from everyone to everyone
    funny = Counter(); fans = Counter(); laughs_on = Counter(); laughed_at = {}
    for reactor, o in haha_edges:
        reactor, p = reactor or me, author(o)
        if not p or p == reactor:
            continue
        funny[p] += 1; fans[reactor] += 1
        if o.get("text"):
            laughs_on[o["guid"]] += 1; laughed_at[o["guid"]] = (p, o["text"])
    line = {}
    for g, _ in laughs_on.most_common():
        line.setdefault(*laughed_at[g])

    def award(counter, denom, k=5):
        rows = [{"name": p, "n": n, "denom": denom(p), "rate": round(100 * n / denom(p), 2) if denom(p) else None}
                for p, n in counter.most_common()]
        rated = [r for r in rows if r["rate"] is not None and count[r["name"]] >= min_part]
        return rows[:k], sorted(rated, key=lambda r: -r["rate"])[:k]

    funny_count, funny_rate = award(funny, lambda p: count[p])
    fans_count, fans_rate = award(fans, lambda p: total - count[p])
    for r in funny_count[:3]:
        r["line"] = line.get(r["name"])

    solo = lambda xs: [{"n": n} for n in xs]
    busiest = by_day.most_common(1)[0]
    return {
        "kind": "group", "name": name, "year": year, "generated": generated,
        "range_end": days[-1].isoformat(),
        "messages": total, "min_participation": min_part,
        "members": [{"name": p, "n": count[p], "share": round(100 * count[p] / total, 1), "first": first[p]}
                    for p in people],
        "active_days": len(days), "busiest_day": [busiest[0].isoformat(), busiest[1]],
        "streak": {"days": best, "from": span[0].isoformat(), "to": span[1].isoformat()},
        "by_month": solo(by_month), "by_weekday": solo(by_wd), "by_hour": solo(by_hour), "heat": heat,
        "reply": reply,
        "night": [{"name": p, "n": n, "share": round(100 * n / count[p], 1)} for p, n in night.most_common(5)],
        "emoji": emo.most_common(10),
        "emoji_by": [{"name": p, "emoji": c.most_common(1)[0][0], "n": c.most_common(1)[0][1]}
                     for p, c in emo_by.items() if c],
        "sig_emoji": _signatures(emo_by, SIG_MIN_EMOJI), "sig_words": _signatures(words_by, SIG_MIN_WORD),
        "tapbacks_total": sum(taps.values()), "tapbacks": taps.most_common(8),
        "tap_givers": [{"name": p, "n": n} for p, n in givers.most_common(5)],
        "monologues": [{"name": p, "n": len(r), "date": r[0]["t"].date().isoformat(),
                        "minutes": round((r[-1]["t"] - r[0]["t"]).total_seconds() / 60)} for p, r in longest_runs],
        "multi_texters": [{"name": p, "n": n, "rate": round(100 * n / count[p], 1)} for p, n in multi.most_common(5)],
        "lengths": lengths, "longest_msg": longest_msg, "filler": fillers[:5],
        "haha": {"funny_count": funny_count, "funny_rate": funny_rate,
                 "fans_count": fans_count, "fans_rate": fans_rate},
    }
