"""Map phone numbers and emails to contact names, from a vCard export or an AddressBook db."""
import re
import sqlite3


def norm_phone(s):
    d = re.sub(r"\D", "", s or "")
    if len(d) == 11 and d.startswith("1"):
        d = d[1:]
    return d[-10:] if len(d) >= 10 else d


def norm_handle(h):
    h = (h or "").strip()
    if "@" in h:
        return h.lower()
    return norm_phone(h) or h


def parse_vcf(text, by_key=None):
    """Contacts.app export (File › Export › Export vCard…): FN/N/ORG plus TEL/EMAIL per card."""
    by_key = {} if by_key is None else by_key
    text = re.sub(r"\r?\n[ \t]", "", text)  # unfold continuation lines
    for card in text.split("BEGIN:VCARD")[1:]:
        fn = n = org = None; keys = []
        for line in card.splitlines():
            if ":" not in line:
                continue
            k, v = line.split(":", 1)
            prop = k.split(";")[0].split(".")[-1].upper()  # strip Apple's "item1." group prefix
            v = v.strip().replace("\\,", ",").replace("\\;", ";")
            if prop == "FN": fn = v
            elif prop == "N":
                parts = v.split(";")
                n = " ".join(x for x in (parts[1] if len(parts) > 1 else "", parts[0]) if x)
            elif prop == "ORG": org = v.split(";")[0]
            elif prop == "TEL": keys.append(norm_phone(v))
            elif prop == "EMAIL": keys.append(v.lower())
        name = fn or n or org
        if name:
            for key in keys:
                if key:
                    by_key.setdefault(key, name)
    return by_key


def _load_abcddb(path, by_key):
    c = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    names = {}
    for pk, fn, ln, org, nick in c.execute(
            "select Z_PK, ZFIRSTNAME, ZLASTNAME, ZORGANIZATION, ZNICKNAME from ZABCDRECORD"):
        n = " ".join(x for x in (fn, ln) if x) or nick or org
        if n:
            names[pk] = n.strip()
    for owner, num in c.execute("select ZOWNER, ZFULLNUMBER from ZABCDPHONENUMBER"):
        if owner in names and num:
            by_key.setdefault(norm_phone(num), names[owner])
    for owner, em in c.execute("select ZOWNER, ZADDRESS from ZABCDEMAILADDRESS"):
        if owner in names and em:
            by_key.setdefault(em.strip().lower(), names[owner])


def load_contacts(paths):
    """Merge contacts from .vcf files and/or AddressBook-v22.abcddb databases."""
    by_key = {}
    for p in paths:
        if str(p).lower().endswith(".vcf"):
            with open(p, encoding="utf-8", errors="replace") as f:
                parse_vcf(f.read(), by_key)
        else:
            _load_abcddb(p, by_key)
    return by_key
