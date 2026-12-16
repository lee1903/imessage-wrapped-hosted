"""Compute iMessage Wrapped statistics from a macOS Messages database (chat.db).

Pure functions, no printing and no file writes, so the same code runs on the
command line and in the browser (Pyodide). Only aggregates are returned, plus
the three messages behind the top-3 "Funniest people", your own messages with the most laugh
and heart reactions (with ties, up to TIES_MAX more of each) and, for each of your top 5 group chats, the messages
behind its top-3 "Funniest people" and its longest message (see groups.py).
"""
import bisect
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from .contacts import load_contacts, norm_handle
from .groups import group_stats

APPLE_EPOCH = 978307200
HAHA_EMOJI = {"\U0001F602", "\U0001F923"}  # 😂 🤣
HEART_EMOJI = {"\u2764\ufe0f", "\u2764", "\u2665\ufe0f", "\u2665"}  # ❤️ ♥️ as emoji reactions
TIES_MAX = 10  # most messages tied for most-reacted listed in the data table, per kind
GROUP_WRAPPEDS = 5  # how many of the top group chats get their own Wrapped
TOP_TEXT_MAX = 280  # longest message text included in the report
TAPBACK_NAMES = {2000: "❤️ Love", 2001: "\U0001F44D Like", 2002: "\U0001F44E Dislike",
                 2003: "\U0001F602 Haha", 2004: "‼️ Emphasize", 2005: "❓ Question",
                 2006: "Emoji", 2007: "Sticker"}
LAUGHED_RE = re.compile(r'^Laughed at [“"](.*)[”"]\s*$', re.S)
REPLY_MAX_GAP = 12 * 3600   # longer gaps start a new conversation rather than count as a reply
LEFT_ON_READ_AFTER = 86400  # no reply (text or tapback) within a day of reading


class WrappedError(Exception):
    """A problem the user can fix. `code` lets the UI show a friendly message."""
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


# ---------------------------------------------------------------- text helpers
def decode_attributed_body(blob):
    """Extract the NSString payload from an NSAttributedString typedstream blob."""
    if not blob:
        return None
    blob = bytes(blob)
    i = blob.find(b"NSString")
    if i < 0:
        return None
    j = blob.find(b"+", i + 8)  # typedstream '+' marks the C-string that follows
    if j < 0 or j > i + 20 or j + 1 >= len(blob):
        return None
    p = j + 1
    n = blob[p]
    if n == 0x81:
        length = int.from_bytes(blob[p + 1:p + 3], "little"); p += 3
    elif n == 0x82:
        length = int.from_bytes(blob[p + 1:p + 5], "little"); p += 5
    else:
        length = n; p += 1
    return blob[p:p + length].decode("utf-8", errors="replace")


def body(text, attributed_body):
    t = text if text is not None else decode_attributed_body(attributed_body)
    return t.replace("￼", "").strip() if t else t


# emoji: base pictograph + optional skin tone / VS16, joined by ZWJ; or a flag pair
_EMO_BASE = ("[\U0001F300-\U0001FAFF☀-➿⬀-⯿⌀-⏿←-⇿"
             "㊗㊙©®‼⁉™ℹ]")
_EMO_MOD = "[\U0001F3FB-\U0001F3FF️]*"
EMOJI_RE = re.compile(f"(?:[\U0001F1E6-\U0001F1FF]{{2}})|(?:{_EMO_BASE}{_EMO_MOD}(?:‍{_EMO_BASE}{_EMO_MOD})*)")


def emojis(s):
    out = []
    for m in EMOJI_RE.findall(s or ""):
        e = m.replace("️", "")
        if e and e not in "©®™":
            out.append(e)
    return out


def _median(xs):
    xs = sorted(xs); n = len(xs)
    return None if not n else (xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2)


def _strip_guid(g):
    """Reactions point at 'p:N/GUID' (a message part) or 'bp:GUID'; return the bare GUID."""
    if not g:
        return None
    if g.startswith("p:"):
        return g.split("/", 1)[1] if "/" in g else g
    if g.startswith("bp:"):
        return g[3:]
    return g


# ---------------------------------------------------------------- database access
def open_messages_db(db_path, immutable=False):
    """Open chat.db read-only. `immutable=True` is required on read-only filesystems (WORKERFS)."""
    uri = f"file:{db_path}?mode=ro" + ("&immutable=1" if immutable else "")
    try:
        db = sqlite3.connect(uri, uri=True)
        tables = {r[0] for r in db.execute("select name from sqlite_master where type='table'")}
    except sqlite3.DatabaseError as e:
        msg = str(e).lower()
        if "malformed" in msg or "disk image" in msg:
            raise WrappedError("malformed", "The chat.db file is damaged or incomplete.") from e
        raise WrappedError("not_sqlite", "That file isn't a Messages database.") from e
    needed = {"message", "handle", "chat", "chat_message_join", "chat_handle_join"}
    if not needed <= tables:
        raise WrappedError("not_messages_db", "That file isn't a Messages database (chat.db).")
    return db


def _columns(db, table):
    return {r[1] for r in db.execute(f"pragma table_info({table})")}


def compute_stats(db_path, vcf_path=None, year=None, tz=None, progress=None, immutable=False,
                  extra_contacts=()):
    """Return a JSON-serializable dict of Wrapped statistics.

    db_path   path to chat.db
    vcf_path  optional contacts export (.vcf); people fall back to phone numbers/emails
    year      calendar year to summarize (default: the current year)
    tz        IANA time zone name, e.g. "America/New_York" (default: system local time)
    progress  optional callback progress(stage, done, total) for UI progress bars
    immutable open the db with immutable=1 (needed for browser WORKERFS mounts)
    """
    def report(stage, done=None, total=None):
        if progress:
            progress(stage, done, total)

    zone = None
    if tz:
        from zoneinfo import ZoneInfo
        zone = ZoneInfo(tz)

    def local(epoch_s):
        if zone:
            return datetime.fromtimestamp(epoch_s, zone).replace(tzinfo=None)
        return datetime.fromtimestamp(epoch_s)

    def ts(apple):
        if not apple:
            return None
        v = apple / 1e9 if apple > 1e11 else apple  # pre-2017 rows stored seconds, later nanoseconds
        return local(v + APPLE_EPOCH)

    def apple_ns(y):
        start = datetime(y, 1, 1, tzinfo=zone) if zone else datetime(y, 1, 1)
        return int((start.timestamp() - APPLE_EPOCH) * 1e9)

    now = datetime.now(zone) if zone else datetime.now()
    year = year or now.year

    # ------------------------------------------------------------ contacts
    report("contacts")
    contact_paths = list(extra_contacts) + ([vcf_path] if vcf_path else [])
    contacts = load_contacts(contact_paths)

    # ------------------------------------------------------------ messages
    db = open_messages_db(db_path, immutable=immutable)
    S, E = apple_ns(year), apple_ns(year + 1)

    handles = {rid: norm_handle(h) for rid, h in db.execute("select ROWID, id from handle")}

    def pid(handle_rowid):
        """Person id: contact name when known (merges phone + email), else the normalized handle."""
        k = handles.get(handle_rowid)
        return contacts.get(k, k) if k else None

    chats = {}
    for rid, style, disp in db.execute("select ROWID, style, display_name from chat"):
        chats[rid] = {"group": style == 43, "name": disp or ""}
    chat_members = defaultdict(set)
    for cid, hid in db.execute("select chat_id, handle_id from chat_handle_join"):
        p = pid(hid)
        if p:
            chat_members[cid].add(p)

    def is_group(cid):
        c = chats.get(cid)
        return bool(c and c["group"])

    def chat_label(cid):
        c = chats.get(cid) or {"name": ""}
        if c["name"]:
            return c["name"]
        mem = sorted(chat_members[cid])
        firsts = [m.split(" ")[0] if not m[:1].isdigit() and "@" not in m else m for m in mem]
        return ", ".join(firsts[:3]) + (f" +{len(firsts) - 3}" if len(firsts) > 3 else "") or "Group chat"

    cols = _columns(db, "message")
    opt = lambda c: f"m.{c}" if c in cols else "NULL"  # columns that older macOS versions lack
    total = db.execute("select count(*) from message where date >= ? and date < ?", (S, E)).fetchone()[0]
    if total == 0:
        raise WrappedError("no_messages", f"No messages from {year} were found in this chat.db.")
    report("reading", 0, total)
    cur = db.execute(f"""
      select m.guid, m.text, {opt('attributedBody')}, m.handle_id, m.is_from_me, m.date, {opt('date_read')},
             {opt('associated_message_type')}, {opt('associated_message_guid')}, {opt('associated_message_emoji')},
             {opt('item_type')}, cmj.chat_id, {opt('destination_caller_id')}
      from message m left join chat_message_join cmj on cmj.message_id = m.ROWID
      where m.date >= ? and m.date < ? order by m.date""", (S, E))

    msgs, reactions, android_laughs = [], [], []
    seen_guid = set()
    my_handles = Counter()  # the numbers and emails I send from
    done = 0
    while True:
        batch = cur.fetchmany(5000)
        if not batch:
            break
        for (guid, text, ab, hid, me, date, dread, atype, aguid, aemoji, itype, cid, caller) in batch:
            if guid in seen_guid:  # a message can join more than one chat (rare); keep the first
                continue
            seen_guid.add(guid)
            t = ts(date)
            if me and caller:
                my_handles[caller] += 1
            atype = atype or 0
            if 2000 <= atype < 4000:
                reactions.append(dict(me=me, who=pid(hid), t=t, type=atype, guid=aguid, emoji=aemoji, chat=cid))
                continue
            if atype != 0 or (itype or 0) != 0 or cid is None:
                continue  # stickers, group events, system rows
            txt = body(text, ab)
            if not me and txt and LAUGHED_RE.match(txt):
                android_laughs.append(dict(who=pid(hid), t=t, chat=cid, quoted=LAUGHED_RE.match(txt).group(1)))
                continue
            msgs.append(dict(guid=guid, me=bool(me), who=pid(hid), t=t, read=dread, chat=cid, text=txt))
        done += len(batch)
        report("reading", done, total)
    if not msgs:
        raise WrappedError("no_messages", f"No messages from {year} were found in this chat.db.")

    report("crunching")
    msg_by_guid = {m["guid"]: m for m in msgs}

    def other_party(cid):
        mem = chat_members.get(cid)
        return next(iter(mem)) if mem and len(mem) == 1 else None

    for m in msgs:
        if not is_group(m["chat"]):
            m["peer"] = other_party(m["chat"]) or m["who"]

    # ------------------------------------------------------------ core counts
    sent = sum(m["me"] for m in msgs)
    received = len(msgs) - sent
    person_counts = defaultdict(lambda: [0, 0])   # 1:1 only: [sent, received]
    group_counts = defaultdict(lambda: [0, 0])
    for m in msgs:
        if is_group(m["chat"]):
            group_counts[m["chat"]][0 if m["me"] else 1] += 1
        elif m.get("peer"):
            person_counts[m["peer"]][0 if m["me"] else 1] += 1

    top_people = sorted(person_counts.items(), key=lambda kv: -sum(kv[1]))[:10]
    gmerge = defaultdict(lambda: [0, 0, 0])  # merge same-named group chats split across chat rows
    for cid, (s, r) in group_counts.items():
        key = chat_label(cid)
        gmerge[key][0] += s; gmerge[key][1] += r
        gmerge[key][2] = max(gmerge[key][2], len(chat_members[cid]) + 1)
    top_groups = sorted(gmerge.items(), key=lambda kv: -(kv[1][0] + kv[1][1]))[:8]

    by_month = [[0, 0] for _ in range(12)]
    by_wd = [[0, 0] for _ in range(7)]
    by_hour = [[0, 0] for _ in range(24)]
    heat = [[0] * 24 for _ in range(7)]
    by_day = Counter()
    for m in msgs:
        k = 0 if m["me"] else 1
        by_month[m["t"].month - 1][k] += 1
        by_wd[m["t"].weekday()][k] += 1
        by_hour[m["t"].hour][k] += 1
        heat[m["t"].weekday()][m["t"].hour] += 1
        by_day[m["t"].date()] += 1
    busiest_day = by_day.most_common(1)[0]

    # ------------------------------------------------------------ latest-night texter (midnight–4:59am)
    night = Counter(); total_from = Counter()
    for m in msgs:
        if not m["me"] and m["who"]:
            total_from[m["who"]] += 1
            if m["t"].hour < 5:
                night[m["who"]] += 1
    night_top = [{"name": p, "n": n, "share": round(100 * n / total_from[p], 1)} for p, n in night.most_common(5)]
    my_night = sum(1 for m in msgs if m["me"] and m["t"].hour < 5)

    # ------------------------------------------------------------ streaks (1:1, consecutive days)
    days_with = defaultdict(set)
    for m in msgs:
        if m.get("peer"):
            days_with[m["peer"]].add(m["t"].date())
    streaks = []
    for p, ds in days_with.items():
        ds = sorted(ds); best = run = 1; bstart = cstart = bend = ds[0]
        for a, b in zip(ds, ds[1:]):
            if b - a == timedelta(days=1):
                run += 1
            else:
                run = 1; cstart = b
            if run > best:
                best, bstart, bend = run, cstart, b
        streaks.append({"name": p, "days": best, "from": bstart.isoformat(), "to": bend.isoformat()})
    streaks.sort(key=lambda x: -x["days"])

    # ------------------------------------------------------------ reply times (1:1)
    my_gaps, their_gaps = [], []
    per_person_gap = defaultdict(lambda: [[], []])
    by_chat = defaultdict(list)
    for m in msgs:
        by_chat[m["chat"]].append(m)
    for cid, ms in by_chat.items():
        if is_group(cid):
            continue
        for a, b in zip(ms, ms[1:]):
            if a["me"] != b["me"]:
                g = (b["t"] - a["t"]).total_seconds()
                if 0 <= g <= REPLY_MAX_GAP:
                    (my_gaps if b["me"] else their_gaps).append(g)
                    if b.get("peer"):
                        per_person_gap[b["peer"]][0 if b["me"] else 1].append(g)
    reply = {
        "mine_median_s": _median(my_gaps), "theirs_median_s": _median(their_gaps),
        "mine_mean_s": sum(my_gaps) / len(my_gaps) if my_gaps else None,
        "theirs_mean_s": sum(their_gaps) / len(their_gaps) if their_gaps else None,
        "n_mine": len(my_gaps), "n_theirs": len(their_gaps),
    }
    reply_people = []
    for p, _ in top_people:
        mg, tg = per_person_gap[p]
        if len(mg) >= 10 and len(tg) >= 10:
            reply_people.append({"name": p, "mine_s": _median(mg), "theirs_s": _median(tg)})

    # ------------------------------------------------------------ emoji
    emo_me, emo_them = Counter(), Counter()
    for m in msgs:
        (emo_me if m["me"] else emo_them).update(emojis(m["text"]))

    # ------------------------------------------------------------ tapbacks
    def tap_label(r):
        base = r["type"] % 1000 + 2000
        if base == 2006:
            return r["emoji"] or "Emoji"
        return TAPBACK_NAMES.get(base, str(base))

    tap_me, tap_them = Counter(), Counter()
    for r in reactions:
        if r["type"] < 3000:
            (tap_me if r["me"] else tap_them)[tap_label(r)] += 1

    # ------------------------------------------------------------ left on read (1:1)
    my_activity = defaultdict(list)
    for m in msgs:
        if m["me"]:
            my_activity[m["chat"]].append(m["t"])
    for r in reactions:
        if r["me"] and r["chat"] is not None:
            my_activity[r["chat"]].append(r["t"])
    for v in my_activity.values():
        v.sort()
    left_on_read = Counter(); incoming_runs = Counter()
    for cid, ms in by_chat.items():
        if is_group(cid):
            continue
        acts = my_activity.get(cid, [])
        for i, m in enumerate(ms):
            if m["me"]:
                continue
            nxt = ms[i + 1] if i + 1 < len(ms) else None
            if nxt is not None and not nxt["me"]:
                continue  # only the end of an incoming run
            peer = m.get("peer")
            if not peer:
                continue
            incoming_runs[peer] += 1
            if not m["read"]:
                continue
            k = bisect.bisect_right(acts, m["t"])
            if k >= len(acts) or (acts[k] - m["t"]).total_seconds() > LEFT_ON_READ_AFTER:
                left_on_read[peer] += 1
    lor = [{"name": p, "n": n, "rate": round(100 * n / incoming_runs[p], 1)}
           for p, n in left_on_read.most_common(8)]

    # ------------------------------------------------------------ Haha awards
    def is_haha(r):
        base = r["type"] % 1000
        return base == 3 or (base == 6 and r["emoji"] in HAHA_EMOJI)

    net = Counter()  # adds minus removals per (reactor, target), so un-reacts cancel out
    for r in reactions:
        if is_haha(r):
            reactor = "ME" if r["me"] else r["who"]
            net[(reactor, _strip_guid(r["guid"]))] += 1 if r["type"] < 3000 else -1
    haha_edges = [k for k, v in net.items() if v > 0]

    orig = {g: msg_by_guid[g] for _, g in haha_edges if g in msg_by_guid}
    missing = list({g for _, g in haha_edges if g and g not in msg_by_guid})  # originals from before the year
    for i in range(0, len(missing), 500):
        chunk = missing[i:i + 500]
        q = (f"select guid, is_from_me, handle_id, text, {opt('attributedBody').replace('m.', '')} "
             f"from message where guid in ({','.join('?' * len(chunk))})")
        for g, me, hid, text, ab in db.execute(q, chunk):
            orig[g] = {"guid": g, "me": bool(me), "who": pid(hid), "text": body(text, ab)}

    funny = Counter(); fans = Counter()
    funny_msgs = defaultdict(list)   # person -> guids I haha'd
    haha_total_on = Counter()        # guid -> hahas from anyone
    unlinked = 0
    for reactor, g in haha_edges:
        o = orig.get(g)
        if not o:
            unlinked += 1
            continue
        haha_total_on[g] += 1
        if reactor == "ME":
            if not o["me"] and o["who"]:
                funny[o["who"]] += 1
                funny_msgs[o["who"]].append(g)
        elif o["me"] and reactor:
            fans[reactor] += 1

    # Android "Laughed at “…”" texts: credit as a fan if they quote one of my messages in that chat
    android_credited = 0
    android_edges = []  # (who laughed, the message, chat), for the group chat Wrappeds
    android_on_mine = Counter()  # guid of my message -> matched Android laughs
    for la in android_laughs:
        ms = by_chat.get(la["chat"], [])
        q = la["quoted"].strip().rstrip("…").strip()
        target = None
        for m in reversed(ms):
            if m["t"] > la["t"]:
                continue
            if m["text"] and q and (m["text"].strip() == q or m["text"].strip().startswith(q[:40])):
                target = m; break
        if target is not None:
            if la["who"]:
                android_edges.append((la["who"], target, la["chat"]))
            if target["me"] and la["who"]:
                fans[la["who"]] += 1; android_credited += 1
                android_on_mine[target["guid"]] += 1
        elif not is_group(la["chat"]) and la["who"]:
            fans[la["who"]] += 1; android_credited += 1  # 1:1 and unmatched: assume it was mine

    their_msgs = Counter(m["who"] for m in msgs if not m["me"] and m["who"])
    my_msgs_by_chat = Counter(m["chat"] for m in msgs if m["me"])
    my_msgs_seen = Counter()
    for cid, n in my_msgs_by_chat.items():
        for p in chat_members.get(cid, ()):
            my_msgs_seen[p] += n

    def award(counter, denom, k=5, min_denom=50):
        rows = [{"name": p, "n": n, "denom": denom.get(p, 0),
                 "rate": round(100 * n / denom[p], 2) if denom.get(p) else None} for p, n in counter.items()]
        by_count = sorted(rows, key=lambda x: -x["n"])[:k]
        by_rate = sorted([r for r in rows if r["denom"] >= min_denom and r["rate"] is not None],
                         key=lambda x: -x["rate"])[:k]
        return by_count, by_rate

    funny_count, funny_rate = award(funny, their_msgs)
    fans_count, fans_rate = award(fans, my_msgs_seen)

    def best_line(person):
        cands = [g for g in funny_msgs[person] if orig[g].get("text")]
        return orig[max(cands, key=lambda g: haha_total_on[g])]["text"] if cands else None

    for r in funny_count[:3]:
        r["line"] = best_line(r["name"])

    # ------------------------------------------------------------ my most-reacted messages
    # Reactions from other people on my messages from this year, net of removals. Ties go to the
    # earliest message; the others tied with it are listed in the data table. Messages without text (photos, etc.) can't be shown, so they're skipped.
    def react_kind(r):
        base = r["type"] % 1000
        if is_haha(r):
            return "laugh"
        if base == 0 or (base == 6 and r["emoji"] in HEART_EMOJI):
            return "heart"
        return None

    net_on_mine = Counter()
    for r in reactions:
        kind = react_kind(r)
        if kind and not r["me"]:
            net_on_mine[(kind, r["who"], _strip_guid(r["guid"]))] += 1 if r["type"] < 3000 else -1
    on_mine = Counter()
    for (kind, _, g), v in net_on_mine.items():
        if v > 0:
            on_mine[(kind, g)] += 1
    for g, n in android_on_mine.items():
        on_mine[("laugh", g)] += n

    def top_mine(kind):
        """(the top message or None, the messages tied with it, how many more ties were left out)"""
        cands = [(n, msg_by_guid[g]) for (k, g), n in on_mine.items()
                 if k == kind and g in msg_by_guid and msg_by_guid[g]["me"] and msg_by_guid[g]["text"]]
        if not cands:
            return None, [], 0
        most = max(n for n, _ in cands)
        top, *ties = [reacted_row(n, m) for n, m in sorted(cands, key=lambda c: c[1]["t"]) if n == most]
        return top, ties[:TIES_MAX], max(0, len(ties) - TIES_MAX)

    def reacted_row(n, m):
        text = m["text"] if len(m["text"]) <= TOP_TEXT_MAX else m["text"][:TOP_TEXT_MAX - 1].rstrip() + "…"
        to = chat_label(m["chat"]) if is_group(m["chat"]) else m.get("peer")
        return {"text": text, "n": n, "date": m["t"].date().isoformat(), "to": to, "group": is_group(m["chat"])}

    tops = {kind: top_mine(kind) for kind in ("laugh", "heart")}

    # ------------------------------------------------------------ the top group chats' own Wrappeds
    # My own name, if my contacts have the number or email I send from, so a group's slides can be
    # shared with the group. Otherwise the slides say "You".
    me_name = next((contacts[k] for k in (norm_handle(h) for h, _ in my_handles.most_common()) if k in contacts), "You")
    wrapped_groups = {name: ([], [], []) for name, _ in top_groups[:GROUP_WRAPPEDS]}
    group_of = {cid: wrapped_groups.get(chat_label(cid)) for cid in group_counts}
    for m in msgs:
        if group_of.get(m["chat"]):
            group_of[m["chat"]][0].append(m)
    haha_chat = {}
    for r in reactions:
        if group_of.get(r["chat"]):
            group_of[r["chat"]][1].append(r)
            if is_haha(r):
                haha_chat["ME" if r["me"] else r["who"], _strip_guid(r["guid"])] = r["chat"]
    for reactor, g in haha_edges:
        if g in orig and (reactor, g) in haha_chat and reactor:
            group_of[haha_chat[reactor, g]][2].append((None if reactor == "ME" else reactor, orig[g]))
    for who, target, cid in android_edges:
        if group_of.get(cid):
            group_of[cid][2].append((who, target))
    generated = now.strftime("%Y-%m-%dT%H:%M")
    group_wrapped = [group_stats(name, *data, me=me_name, year=year, generated=generated, emojis=emojis,
                                 median=_median, tap_label=tap_label, reply_max_gap=REPLY_MAX_GAP)
                     for name, data in wrapped_groups.items()]

    pair = lambda lst: [{"sent": a, "received": b} for a, b in lst]
    return {
        "year": year,
        "generated": generated,
        "range_end": max(m["t"] for m in msgs).date().isoformat(),
        "contacts_loaded": bool(contacts),
        "totals": {"messages": len(msgs), "sent": sent, "received": received,
                   "people": len(person_counts), "groups": len(gmerge),
                   "busiest_day": [busiest_day[0].isoformat(), busiest_day[1]],
                   "tapbacks_sent": sum(tap_me.values()), "tapbacks_received": sum(tap_them.values()),
                   "my_night_msgs": my_night},
        "top_people": [{"name": p, "sent": s, "received": r} for p, (s, r) in top_people],
        "top_groups": [{"name": n, "sent": s, "received": r, "members": mem} for n, (s, r, mem) in top_groups],
        "by_month": pair(by_month), "by_weekday": pair(by_wd), "by_hour": pair(by_hour), "heat": heat,
        "night": night_top, "streaks": streaks[:5], "reply": reply, "reply_people": reply_people,
        "emoji_me": emo_me.most_common(10), "emoji_them": emo_them.most_common(10),
        "tap_me": tap_me.most_common(8), "tap_them": tap_them.most_common(8),
        "left_on_read": lor,
        "top_texts": {kind: top for kind, (top, _, _) in tops.items()},
        "top_text_ties": {kind: {"rows": ties, "more": more} for kind, (_, ties, more) in tops.items()},
        "haha": {"funny_count": funny_count, "funny_rate": funny_rate,
                 "fans_count": fans_count, "fans_rate": fans_rate,
                 "edges": len(haha_edges), "unlinked": unlinked,
                 "android_laughs": len(android_laughs), "android_credited": android_credited},
        "group_wrapped": group_wrapped,
    }
