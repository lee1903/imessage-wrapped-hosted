"""Tests for imwrapped against the synthetic fixture in tests/fixture.py (no real data)."""
import os
import re
import sys

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(__file__))

import fixture  # noqa: E402
from imwrapped import WrappedError, build_wrapped, compute_stats, render_html  # noqa: E402
from imwrapped.contacts import parse_vcf  # noqa: E402
from imwrapped.stats import decode_attributed_body, emojis  # noqa: E402

LA = "America/Los_Angeles"


@pytest.fixture(scope="module")
def fx(tmp_path_factory):
    d = tmp_path_factory.mktemp("fx")
    fixture.build(str(d)); fixture.build(str(d), legacy=True)
    return d


@pytest.fixture(scope="module")
def stats(fx):
    return compute_stats(str(fx / "chat.db"), str(fx / "contacts.vcf"), year=2026, tz=LA)


def names(rows):
    return [r["name"] for r in rows]


# ------------------------------------------------------------------ helpers
def test_decode_attributed_body_short_and_long():
    assert decode_attributed_body(fixture.attributed_body("still up")) == "still up"
    long = "x" * 200 + " \U0001F431"  # > 127 bytes uses the 0x81 two-byte length
    assert decode_attributed_body(fixture.attributed_body(long)) == long
    assert decode_attributed_body(None) is None
    assert decode_attributed_body(b"no string here") is None


def test_parse_vcf_unfolds_lines_and_normalizes():
    keys = parse_vcf(fixture.VCF)
    assert keys["4155550101"] == "Alice Example"   # folded "item1.TEL" line, +1 prefix stripped
    assert keys["alice@example.com"] == "Alice Example"  # email lowercased
    assert keys["4155550102"] == "Bob Sample"      # dotted format
    assert keys["4155550103"] == "Carol Test"


def test_emoji_extraction():
    assert emojis("hi \U0001F602\U0001F602 and ❤️") == ["\U0001F602", "\U0001F602", "❤"]
    assert emojis("\U0001F468‍\U0001F469‍\U0001F467") == ["\U0001F468‍\U0001F469‍\U0001F467"]
    assert emojis("(c) © 2026") == []


# ------------------------------------------------------------------ totals and rankings
def test_totals_exclude_tapbacks_events_stickers_and_android_laughs(stats):
    T = stats["totals"]
    assert (T["messages"], T["sent"], T["received"]) == (26, 12, 14)
    assert T["people"] == 4 and T["groups"] == 2


def test_contacts_merge_phone_and_email(stats):
    top = stats["top_people"][0]
    assert top == {"name": "Alice Example", "sent": 6, "received": 6}
    assert names(stats["top_people"]) == ["Alice Example", "Bob Sample", "Carol Test", "4155550104"]


def test_group_labels(stats):
    assert [(g["name"], g["sent"], g["received"]) for g in stats["top_groups"]] == [
        ("Test Group", 1, 2), ("4155550104, Bob", 1, 1)]


def test_without_contacts_falls_back_to_numbers(fx):
    s = compute_stats(str(fx / "chat.db"), None, year=2026, tz=LA)
    assert s["contacts_loaded"] is False
    assert stats_names(s) >= {"4155550101", "alice@example.com", "4155550102"}


def stats_names(s):
    return set(names(s["top_people"]))


# ------------------------------------------------------------------ time-based stats
def test_streak_spans_merged_handles(stats):
    assert stats["streaks"][0] == {"name": "Alice Example", "days": 6, "from": "2026-01-10", "to": "2026-01-15"}


def test_night_owl_uses_local_time(stats, fx):
    assert stats["night"] == [{"name": "Bob Sample", "n": 2, "share": 40.0}]
    assert stats["totals"]["my_night_msgs"] == 1
    utc = compute_stats(str(fx / "chat.db"), str(fx / "contacts.vcf"), year=2026, tz="UTC")
    assert utc["night"] == []  # 08:00 and 09:30 UTC are not night


def test_year_boundaries_follow_time_zone(fx):
    la = compute_stats(str(fx / "chat.db"), None, year=2026, tz=LA)
    utc = compute_stats(str(fx / "chat.db"), None, year=2026, tz="UTC")
    assert la["range_end"] == "2026-12-31"   # Jan 1 2027 07:30 UTC is still 2026 in LA
    assert utc["range_end"] == "2026-05-06"
    assert la["totals"]["messages"] == utc["totals"]["messages"] == 26  # one in, one out each way


def test_reply_times(stats):
    R = stats["reply"]
    assert (R["mine_median_s"], R["theirs_median_s"], R["n_mine"], R["n_theirs"]) == (60, 360, 8, 1)


def test_left_on_read(stats):
    assert stats["left_on_read"] == [{"name": "Bob Sample", "n": 1, "rate": 50.0}]


# ------------------------------------------------------------------ emoji and tapbacks
def test_emoji(stats):
    assert dict(stats["emoji_them"])["\U0001F602"] == 2
    assert sorted(e for e, _ in stats["emoji_me"]) == sorted(["\U0001F602", "\U0001F525", "\U0001F431", "\U0001F44B"])


def test_tapbacks(stats):
    assert dict(stats["tap_me"]) == {"\U0001F602 Haha": 4, "❤️ Love": 1}
    assert dict(stats["tap_them"]) == {"\U0001F602 Haha": 3, "\U0001F602": 1, "\U0001F525": 1,
                                       "\u2764\ufe0f Love": 3, "\u2764\ufe0f": 1}
    assert (stats["totals"]["tapbacks_sent"], stats["totals"]["tapbacks_received"]) == (5, 9)


# ------------------------------------------------------------------ Haha awards
def test_funniest_counts_my_hahas_including_old_messages(stats):
    H = stats["haha"]
    assert [(r["name"], r["n"]) for r in H["funny_count"]] == [("Bob Sample", 3), ("Alice Example", 1)]
    assert H["funny_count"][0]["line"] == "group joke one"  # the one with the most hahas overall
    assert H["funny_count"][1]["line"] == "hi day 10"


def test_fans_count_emoji_hahas_android_laughs_and_removals(stats):
    H = stats["haha"]
    # Carol: 😂 emoji tapback + Android "Laughed at" text. Bob laughed then un-laughed: 0.
    assert [(r["name"], r["n"]) for r in H["fans_count"]] == [("Carol Test", 2), ("Alice Example", 1)]
    assert (H["android_laughs"], H["android_credited"], H["edges"], H["unlinked"]) == (1, 1, 7, 0)


def test_legacy_schema_without_emoji_column(fx):
    s = compute_stats(str(fx / "chat-legacy.db"), str(fx / "contacts.vcf"), year=2026, tz=LA)
    assert s["totals"]["messages"] == 26
    # without associated_message_emoji, Carol's 😂 reaction can't be recognized; her Android laugh still counts
    assert [(r["name"], r["n"]) for r in s["haha"]["fans_count"]] == [("Alice Example", 1), ("Carol Test", 1)]


# ------------------------------------------------------------------ my most-reacted messages
def test_most_laughed_at_message(stats):
    # G2: Alice's haha + Carol's 😂 (Bob's haha was taken back) beats C1's one Android "Laughed at"
    assert stats["top_texts"]["laugh"] == {"text": "my group joke", "n": 2, "date": "2026-04-04",
                                           "to": "Test Group", "group": True}


def test_most_loved_message_breaks_ties_by_earliest(stats):
    # AR1, B3 and G2 each end with one heart (G2: Bob's ❤️ counts, Alice's love was removed),
    # so the earliest, AR1 on Jan 11, wins. My own love on Alice's G3 doesn't count.
    assert stats["top_texts"]["heart"] == {"text": "hey!", "n": 1, "date": "2026-01-11",
                                           "to": "Alice Example", "group": False}


def test_tied_messages_are_listed_after_the_top_one(stats, fx):
    ties = stats["top_text_ties"]
    assert ties["laugh"] == {"rows": [], "more": 0}  # G2 wins outright
    assert [(r["n"], r["text"], r["to"]) for r in ties["heart"]["rows"]] == [
        (1, "go to bed \U0001F525", "Bob Sample"), (1, "my group joke", "Test Group")]
    assert ties["heart"]["more"] == 0
    # A long list of ties (say, many messages with one heart each) is cut off, and the rest counted.
    db, con = _copy_db(fx, "chat-ties.db")
    for i in range(25):
        _add(con, f"T{i}", 1, 1, 1, fixture.t(2026, 7, 1, 12, i), f"tie {i}")
        _add(con, f"TH{i}", 1, 1, 0, fixture.t(2026, 7, 1, 13, i), atype=2000, aguid=f"p:0/T{i}")
    con.commit(); con.close()
    heart = compute_stats(db, None, year=2026, tz=LA)["top_text_ties"]["heart"]
    assert (len(heart["rows"]), heart["more"]) == (10, 17)


def _copy_db(fx, name):
    import shutil, sqlite3
    db = str(fx / name)
    shutil.copy(fx / "chat.db", db)
    return db, sqlite3.connect(db)


def _add(con, guid, chat, handle, me, date, text=None, atype=0, aguid=None):
    cur = con.execute("insert into message (guid, text, handle_id, is_from_me, date, associated_message_type,"
                      " associated_message_guid, item_type) values (?, ?, ?, ?, ?, ?, ?, 0)",
                      (guid, text, handle, me, date, atype, aguid))
    con.execute("insert into chat_message_join (chat_id, message_id) values (?, ?)", (chat, cur.lastrowid))


def test_android_laugh_counts_toward_most_laughed(fx):
    # Without the group chat's reactions, C1 (Carol's Android "Laughed at") is my only laughed-at message.
    db, con = _copy_db(fx, "chat-nogroup.db")
    con.execute("delete from message where guid in ('R1','R2','R3','R4','R5','R6')")
    con.commit(); con.close()
    s = compute_stats(db, str(fx / "contacts.vcf"), year=2026, tz=LA)
    assert s["top_texts"]["laugh"] == {"text": "my joke about cats", "n": 1, "date": "2026-03-03",
                                       "to": "Carol Test", "group": False}


def test_most_reacted_long_text_is_shortened(fx):
    db, con = _copy_db(fx, "chat-long.db")
    _add(con, "LONG", 1, 1, 1, fixture.t(2026, 6, 1), "y" * 400)
    _add(con, "LH1", 1, 1, 0, fixture.t(2026, 6, 1, 13), atype=2000, aguid="p:0/LONG")
    _add(con, "LH2", 5, 3, 0, fixture.t(2026, 6, 1, 14), atype=2000, aguid="p:0/LONG")  # different reactor
    con.commit(); con.close()
    top = compute_stats(db, None, year=2026, tz=LA)["top_texts"]["heart"]
    assert top["n"] == 2
    assert len(top["text"]) == 280 and top["text"].endswith("…")


def test_no_reactions_means_no_top_texts(fx):
    db, con = _copy_db(fx, "chat-noreact.db")
    con.execute("delete from message where associated_message_type between 2000 and 3999")
    con.execute("delete from message where text like 'Laughed at%'")
    con.commit(); con.close()
    s = compute_stats(db, None, year=2026, tz=LA)
    assert s["top_texts"] == {"laugh": None, "heart": None}


# ------------------------------------------------------------------ the group chats' own Wrappeds
def test_group_wrapped_matches_the_top_groups(stats):
    assert [(g["name"], g["messages"]) for g in stats["group_wrapped"]] == [
        (g["name"], g["sent"] + g["received"]) for g in stats["top_groups"]][:5]


def test_group_wrapped_counts_everyone(stats):
    g = stats["group_wrapped"][0]
    assert g["kind"] == "group" and g["name"] == "Test Group"
    assert {m["name"]: m["n"] for m in g["members"]} == {"Bob Sample": 1, "You": 1, "Alice Example": 1}
    # G1 (Bob): me + Alice. G2 (me): Alice's haha + Carol's emoji; Bob's was taken back.
    assert {r["name"]: (r["n"], r["line"]) for r in g["haha"]["funny_count"]} == {
        "Bob Sample": (2, "group joke one"), "You": (2, "my group joke")}
    assert {r["name"]: r["n"] for r in g["haha"]["fans_count"]} == {"Alice Example": 2, "You": 1, "Carol Test": 1}
    assert {r["name"]: r["median_s"] for r in g["reply"]} == {"You": 60, "Alice Example": 60}


def test_group_wrapped_monologue_signature_filler_and_my_name(fx):
    db, con = _copy_db(fx, "chat-group.db")
    con.execute("alter table message add column destination_caller_id text")
    for i in range(6):  # six texts in a row from Bob...
        _add(con, f"M{i}", 5, 3, 0, fixture.t(2026, 6, 1, 12, i), "kayak https://kayak.example/trip lake")
    _add(con, "M6", 5, 3, 0, fixture.t(2026, 6, 1, 16), "ok!")  # ...then a pause of hours
    _add(con, "M7", 5, 0, 1, fixture.t(2026, 6, 2, 12), "what a wonderful long message this one is " * 20)
    con.execute("update message set destination_caller_id = '+14155550999' where is_from_me = 1")
    con.commit(); con.close()
    vcf = fx / "me.vcf"
    vcf.write_text(fixture.VCF + "BEGIN:VCARD\nFN:Robin Me\nTEL:+1 415 555 0999\nEND:VCARD\n")
    g = compute_stats(db, str(vcf), year=2026, tz=LA)["group_wrapped"][0]
    assert {m["name"] for m in g["members"]} == {"Bob Sample", "Alice Example", "Robin Me"}
    assert (g["monologues"][0]["name"], g["monologues"][0]["n"], g["monologues"][0]["minutes"]) == ("Bob Sample", 6, 5)
    sig = [x for x in g["sig_words"] if x["name"] == "Bob Sample"][0]
    assert sig["token"] in ("kayak", "lake") and (sig["n"], sig["others"]) == (6, 0)
    assert {r["name"]: r["ok"] for r in g["filler"]} == {"Bob Sample": 1, "Alice Example": 1}  # "ok!" and "ok"
    assert (g["longest_msg"]["name"], g["longest_msg"]["words"]) == ("Robin Me", 160)
    assert len(g["longest_msg"]["text"]) <= 220
    assert (g["streak"]["days"], g["active_days"]) == (2, 3)


def test_group_report_contains_only_that_group(stats):
    html = render_html({**stats["group_wrapped"][0], "name": "<b>Us & them</b>"})
    assert "<title>&lt;b&gt;Us &amp; them&lt;/b&gt; · 2026 iMessage Wrapped</title>" in html
    assert "my group joke" in html and "hi day 10" not in html and "top_people\":" not in html


# ------------------------------------------------------------------ errors
@pytest.mark.parametrize("name,code", [("not-sqlite.db", "not_sqlite"), ("other.db", "not_messages_db")])
def test_wrong_files(fx, name, code):
    with pytest.raises(WrappedError) as e:
        compute_stats(str(fx / name))
    assert e.value.code == code


def test_year_without_messages(fx):
    with pytest.raises(WrappedError) as e:
        compute_stats(str(fx / "chat.db"), year=2019, tz=LA)
    assert e.value.code == "no_messages"


def test_immutable_read_only_open(fx):
    s = compute_stats(str(fx / "chat.db"), None, year=2026, tz=LA, immutable=True)
    assert s["totals"]["messages"] == 26


def test_progress_callback(fx):
    seen = []
    compute_stats(str(fx / "chat.db"), None, year=2026, tz=LA, progress=lambda *a: seen.append(a))
    stages = [s[0] for s in seen]
    assert stages[0] == "contacts" and "reading" in stages and stages[-1] == "crunching"
    assert seen[stages.index("crunching") - 1][1] == seen[stages.index("crunching") - 1][2]  # reading finished


# ------------------------------------------------------------------ the report
def test_build_wrapped_is_self_contained(fx):
    html = build_wrapped(str(fx / "chat.db"), str(fx / "contacts.vcf"), year=2026, tz=LA)
    assert html.startswith("<!DOCTYPE html>")
    assert "<link" not in html
    assert not re.search(r"""(?:src|href|action)\s*=\s*["']?\s*(?:https?:)?//""", html, re.I)
    assert not re.search(r"""url\(\s*["']?\s*(?:https?:)?//""", html, re.I)
    assert not re.search(r"""(?:fetch|import|importScripts)\(\s*["'`](?:https?:)?//""", html)
    assert "window.__WRAPPED_DATA__=" in html and "window.__WRAPPED_FONTS__={\"latin\"" in html
    assert "group joke one" in html  # the haha'd line is included...
    assert "my group joke" in html   # ...and your most-reacted messages...
    assert "you never answer" not in html  # ...but other message text is not


def test_cli_still_works(fx, tmp_path, monkeypatch):
    import wrapped
    monkeypatch.chdir(tmp_path)
    wrapped.main(["--db", str(fx / "chat.db"), "--contacts", str(fx / "contacts.vcf"), "--year", "2026", "--tz", LA])
    assert (tmp_path / "wrapped_2026.json").exists() and (tmp_path / "wrapped_2026.html").exists()
