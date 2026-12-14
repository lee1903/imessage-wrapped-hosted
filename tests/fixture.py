"""Build a small synthetic chat.db + contacts.vcf for tests. Every name and number here is fake.

    python3 tests/fixture.py OUT_DIR    # writes OUT_DIR/chat.db, contacts.vcf and two bad files

Times are UTC instants. Tests run with tz="America/Los_Angeles" (UTC-8 in winter, UTC-7 in summer).
"""
import os
import sqlite3
import sys
from datetime import datetime, timezone

APPLE_EPOCH = 978307200

# handle ROWID -> address
HANDLES = {
    1: "+14155550101",       # Alice (phone)
    2: "alice@example.com",  # Alice (email) - same contact, must merge
    3: "+14155550102",       # Bob
    4: "+14155550103",       # Carol (Android: sends "Laughed at" texts)
    5: "+14155550104",       # not in contacts
}
# chat ROWID -> (style, display_name, member handles); style 45 = 1:1, 43 = group
CHATS = {
    1: (45, "", [1]),
    2: (45, "", [2]),
    3: (45, "", [3]),
    4: (45, "", [4]),
    5: (43, "Test Group", [1, 3, 4]),
    6: (43, "", [3, 5]),
    7: (45, "", [5]),
}

VCF = """BEGIN:VCARD\r
VERSION:3.0\r
N:Example;Alice;;;\r
FN:Alice Example\r
item1.TEL;type=CELL;type=pref:+1 (415) 555-\r
 0101\r
item2.EMAIL;type=INTERNET:Alice@Example.com\r
END:VCARD\r
BEGIN:VCARD\r
VERSION:3.0\r
N:Sample;Bob;;;\r
FN:Bob Sample\r
TEL;type=CELL:415.555.0102\r
END:VCARD\r
BEGIN:VCARD\r
VERSION:3.0\r
N:Test;Carol;;;\r
FN:Carol Test\r
TEL:(415) 555-0103\r
END:VCARD\r
"""


def attributed_body(text):
    """A minimal NSAttributedString typedstream blob holding `text` (as macOS writes it)."""
    raw = text.encode("utf-8")
    n = len(raw)
    length = bytes([n]) if n < 0x80 else b"\x81" + n.to_bytes(2, "little")
    return (b"\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject"
            b"\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+" + length + raw +
            b"\x86\x84\x02iI\x01" + bytes([min(n, 127)]) + b"\x92\x84\x84\x84\x0cNSDictionary\x00\x94\x84\x01i\x00\x86\x86")


def t(y, mo, d, h=12, mi=0):
    """Apple-epoch nanoseconds for a UTC time."""
    return int((datetime(y, mo, d, h, mi, tzinfo=timezone.utc).timestamp() - APPLE_EPOCH) * 1e9)


def messages():
    """(guid, chat, handle, is_from_me, date, text, attributed_text, assoc_type, assoc_guid, emoji, item_type, read)"""
    M = []
    def msg(guid, chat, handle, me, date, text=None, ab=None, atype=0, aguid=None, emoji=None, itype=0, read=True):
        M.append((guid, chat, handle, me, date, text, ab, atype, aguid, emoji, itype, read))

    # Alice, phone 1:1: Jan 10-14 at 18:00 UTC (10:00 LA), each answered by me a minute later
    for i, day in enumerate(range(10, 15)):
        msg(f"A{i}", 1, 1, 0, t(2026, 1, day, 18, 0), f"hi day {day}")
        msg(f"AR{i}", 1, 1, 1, t(2026, 1, day, 18, 1), "hey!")
    # Alice, email 1:1 on Jan 15 (same contact, so the streak becomes 6 days)
    msg("AE1", 2, 2, 0, t(2026, 1, 15, 18, 0), "via email \U0001F602\U0001F602")
    msg("AE2", 2, 2, 1, t(2026, 1, 15, 18, 2), "got it \U0001F602")

    # Bob 1:1: two messages after midnight LA time (08:00 and 09:30 UTC), my reply, then one I leave on read
    msg("B1", 3, 3, 0, t(2026, 2, 2, 8, 0), "late night \U0001F525")
    msg("B2", 3, 3, 0, t(2026, 2, 2, 9, 30), None, ab="still up")  # body only in attributedBody
    msg("B3", 3, 3, 1, t(2026, 2, 2, 9, 31), "go to bed \U0001F525")
    msg("B4", 3, 3, 0, t(2026, 3, 1, 20, 0), "you never answer", read=True)

    # Carol 1:1 (Android): she "Laughed at" my message, plus a long attributedBody-only message from me
    msg("C1", 4, 4, 1, t(2026, 3, 3, 17, 0), "my joke about cats")
    msg("C2", 4, 4, 0, t(2026, 3, 3, 17, 5), "Laughed at “my joke about cats”")
    msg("C3", 4, 4, 0, t(2026, 3, 3, 17, 6), "lol")
    msg("C4", 4, 4, 1, t(2026, 3, 3, 17, 7), None, ab="x" * 200 + " \U0001F431")

    # Named group
    msg("G1", 5, 3, 0, t(2026, 4, 4, 19, 0), "group joke one")
    msg("G2", 5, 0, 1, t(2026, 4, 4, 19, 1), "my group joke")
    msg("G3", 5, 1, 0, t(2026, 4, 4, 19, 2), "ok")
    msg("R1", 5, 0, 1, t(2026, 4, 4, 19, 3), "Laughed at “group joke one”", atype=2003, aguid="p:0/G1")
    msg("R2", 5, 1, 0, t(2026, 4, 4, 19, 4), "Laughed at “my group joke”", atype=2003, aguid="p:0/G2")
    msg("R3", 5, 4, 0, t(2026, 4, 4, 19, 5), "Reacted \U0001F602 to “my group joke”", atype=2006, aguid="p:0/G2", emoji="\U0001F602")
    msg("R4", 5, 3, 0, t(2026, 4, 4, 19, 6), "Laughed at “my group joke”", atype=2003, aguid="p:0/G2")
    msg("R5", 5, 3, 0, t(2026, 4, 4, 19, 7), "Removed a laugh from “my group joke”", atype=3003, aguid="p:0/G2")
    msg("R6", 5, 1, 0, t(2026, 4, 4, 19, 8), "Laughed at “group joke one”", atype=2003, aguid="p:0/G1")
    msg("R7", 5, 0, 1, t(2026, 4, 4, 19, 9), "Loved “ok”", atype=2000, aguid="p:0/G3")
    msg("R8", 5, 1, 0, t(2026, 4, 4, 19, 10), "Reacted \U0001F525 to “my group joke”", atype=2006, aguid="p:0/G2", emoji="\U0001F525")
    # Hearts on my messages: three with one heart each (the earliest, AR1, wins the tie). On G2,
    # Bob's ❤️ emoji counts and Alice's love is taken back, so G2 also ends at one.
    msg("H1", 1, 1, 0, t(2026, 1, 11, 18, 3), "Loved “hey!”", atype=2000, aguid="p:0/AR1")
    msg("H2", 3, 3, 0, t(2026, 2, 2, 9, 40), "Loved “go to bed”", atype=2000, aguid="p:0/B3")
    msg("H3", 5, 3, 0, t(2026, 4, 4, 19, 13), "Reacted ❤️ to “my group joke”", atype=2006, aguid="p:0/G2", emoji="\u2764\ufe0f")
    msg("H4", 5, 1, 0, t(2026, 4, 4, 19, 14), "Loved “my group joke”", atype=2000, aguid="p:0/G2")
    msg("H5", 5, 1, 0, t(2026, 4, 4, 19, 15), "Removed a heart from “my group joke”", atype=3000, aguid="p:0/G2")
    msg("EV", 5, 0, 1, t(2026, 4, 4, 19, 11), None, itype=1)  # "named the conversation" event: not a message
    msg("ST", 5, 0, 1, t(2026, 4, 4, 19, 12), None, atype=1000, aguid="p:0/G3")  # sticker: not a message

    # Unnamed group + unknown number
    msg("U1", 6, 5, 0, t(2026, 5, 5, 12, 0), "hey all")
    msg("U2", 6, 0, 1, t(2026, 5, 5, 12, 1), "hi \U0001F44B")
    msg("U3", 7, 5, 1, t(2026, 5, 6, 12, 0), "who is this?")

    # My haha (in 2026) on Bob's joke from 2025, and on two 2026 messages
    msg("OLD1", 3, 3, 0, t(2025, 12, 1, 20, 0), "old joke")
    msg("R9", 3, 3, 1, t(2026, 1, 2, 20, 0), "Laughed at “old joke”", atype=2003, aguid="bp:OLD1")
    msg("R10", 3, 3, 1, t(2026, 2, 2, 8, 5), "Laughed at “late night”", atype=2003, aguid="p:0/B1")
    msg("R11", 1, 1, 1, t(2026, 1, 10, 18, 2), "Laughed at “hi day 10”", atype=2003, aguid="p:0/A0")

    # Year boundaries: Jan 1 2026 07:30 UTC is still Dec 31 2025 in Los Angeles
    msg("Y1", 3, 3, 0, t(2026, 1, 1, 7, 30), "happy new year (LA: still 2025)")
    msg("Y2", 3, 3, 0, t(2027, 1, 1, 7, 30), "2026 in LA, 2027 in UTC")
    return M


def build(out_dir, legacy=False):
    """Write chat.db (legacy=True drops columns older macOS lacks) and contacts.vcf into out_dir."""
    os.makedirs(out_dir, exist_ok=True)
    db_path = os.path.join(out_dir, "chat-legacy.db" if legacy else "chat.db")
    if os.path.exists(db_path):
        os.remove(db_path)
    db = sqlite3.connect(db_path)
    emoji_col = "" if legacy else ", associated_message_emoji TEXT"
    db.executescript(f"""
      CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
      CREATE TABLE chat (ROWID INTEGER PRIMARY KEY, guid TEXT, style INTEGER, display_name TEXT, chat_identifier TEXT);
      CREATE TABLE message (ROWID INTEGER PRIMARY KEY, guid TEXT UNIQUE, text TEXT, attributedBody BLOB,
        handle_id INTEGER, is_from_me INTEGER, date INTEGER, date_read INTEGER, associated_message_type INTEGER,
        associated_message_guid TEXT, item_type INTEGER{emoji_col});
      CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
      CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
      CREATE INDEX message_idx_date ON message(date);
    """)
    db.executemany("insert into handle values (?,?,?)", [(k, v, "iMessage") for k, v in HANDLES.items()])
    for cid, (style, name, members) in CHATS.items():
        db.execute("insert into chat values (?,?,?,?,?)", (cid, f"chat{cid}", style, name, f"chat{cid}"))
        db.executemany("insert into chat_handle_join values (?,?)", [(cid, h) for h in members])
    for i, (guid, chat, handle, me, date, text, ab, atype, aguid, emoji, itype, read) in enumerate(messages(), 1):
        row = [i, guid, text, attributed_body(ab) if ab else None, handle, me, date,
               date + 60_000_000_000 if read and not me else 0, atype, aguid, itype]
        if not legacy:
            row.append(emoji)
        db.execute(f"insert into message values ({','.join('?' * len(row))})", row)
        db.execute("insert into chat_message_join values (?,?)", (chat, i))
    db.commit(); db.close()

    with open(os.path.join(out_dir, "contacts.vcf"), "w", encoding="utf-8", newline="") as f:
        f.write(VCF)
    with open(os.path.join(out_dir, "not-sqlite.db"), "wb") as f:
        f.write(b"this is not a database\n" * 50)
    other = os.path.join(out_dir, "other.db")
    if os.path.exists(other):
        os.remove(other)
    sqlite3.connect(other).executescript("create table notes (id integer primary key, body text);")
    return db_path


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), ".fixtures")
    build(out); build(out, legacy=True)
    print(f"wrote fixtures to {out}")
