"""Made-up stats for the sample slides on the landing page. Every name and message here is fictional.

    python3 scripts/preview_data.py OUT.html

Writes a report (render_html) for an invented person's year, used by scripts/previews.mjs.
"""
import os
import random
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from imwrapped import render_html  # noqa: E402

rng = random.Random(2026)

PEOPLE = [("Maya Chen", 2210, 2394), ("Jordan Reyes", 1530, 1688), ("Priya Patel", 1102, 1251),
          ("Sam Okafor", 806, 871), ("Lena Fischer", 642, 590), ("Theo Martin", 411, 455),
          ("Ava Brooks", 388, 342), ("Noah Kim", 251, 309)]
GROUPS = [("Roommates 🏠", 1840, 4210, 4), ("Ski Trip 2026 🎿", 512, 2265, 7), ("Family", 401, 1384, 5),
          ("Book Club", 158, 920, 6), ("Fantasy League", 96, 1118, 10)]


def pairs(n, total_sent, total_recv):
    w = [rng.uniform(0.6, 1.4) for _ in range(n)]
    s = sum(w)
    return [{"sent": round(total_sent * x / s), "received": round(total_recv * x / s)} for x in w]


sent = sum(p[1] for p in PEOPLE) + sum(g[1] for g in GROUPS)
recv = sum(p[2] for p in PEOPLE) + sum(g[2] for g in GROUPS)
hours = [0.4, 0.2, 0.1, 0.05, 0.03, 0.05, 0.2, 0.6, 1.0, 1.1, 1.2, 1.3, 1.6, 1.4, 1.3, 1.4, 1.6, 1.9, 2.3, 2.6,
         2.8, 2.7, 2.1, 1.1]
hs = sum(hours)

stats = {
    "year": 2026,
    "generated": "2026-12-31T23:59",
    "range_end": "2026-12-31",
    "contacts_loaded": True,
    "totals": {"messages": sent + recv, "sent": sent, "received": recv, "people": 214, "groups": 37,
               "busiest_day": ["2026-07-04", 612], "tapbacks_sent": 3876, "tapbacks_received": 4410,
               "my_night_msgs": 905},
    "top_people": [{"name": n, "sent": s, "received": r} for n, s, r in PEOPLE],
    "top_groups": [{"name": n, "sent": s, "received": r, "members": m} for n, s, r, m in GROUPS],
    "by_month": pairs(12, sent, recv),
    "by_weekday": pairs(7, sent, recv),
    "by_hour": [{"sent": round(sent * h / hs), "received": round(recv * h / hs)} for h in hours],
    "heat": [[round((sent + recv) * h / hs / 7 * rng.uniform(0.7, 1.3)) for h in hours] for _ in range(7)],
    "night": [{"name": "Jordan Reyes", "n": 342, "share": 20.3}, {"name": "Sam Okafor", "n": 118, "share": 13.5}],
    "streaks": [{"name": "Maya Chen", "days": 87, "from": "2026-03-02", "to": "2026-05-27"},
                {"name": "Jordan Reyes", "days": 41, "from": "2026-08-10", "to": "2026-09-19"}],
    "reply": {"mine_median_s": 94, "theirs_median_s": 151, "mine_mean_s": 640, "theirs_mean_s": 902,
              "n_mine": 5120, "n_theirs": 4877},
    "reply_people": [{"name": "Maya Chen", "mine_s": 41, "theirs_s": 38},
                     {"name": "Jordan Reyes", "mine_s": 132, "theirs_s": 75},
                     {"name": "Priya Patel", "mine_s": 210, "theirs_s": 344}],
    "emoji_me": [["😂", 1204], ["😭", 688], ["❤️", 512], ["💀", 430], ["🙏", 211], ["✨", 150]],
    "emoji_them": [["😂", 1390], ["❤️", 802], ["😭", 515], ["👀", 260], ["🔥", 199]],
    "tap_me": [["😂 Haha", 1630], ["❤️ Love", 1288], ["‼️ Emphasize", 501], ["👍 Like", 457]],
    "tap_them": [["❤️ Love", 1745], ["😂 Haha", 1502], ["👍 Like", 630], ["‼️ Emphasize", 533]],
    "left_on_read": [{"name": "Theo Martin", "n": 23, "rate": 18.4}, {"name": "Lena Fischer", "n": 17, "rate": 11.2},
                     {"name": "Noah Kim", "n": 12, "rate": 9.7}, {"name": "Ava Brooks", "n": 9, "rate": 6.1},
                     {"name": "Sam Okafor", "n": 6, "rate": 2.4}],
    "top_texts": {
        "laugh": {"text": "update: the raccoon has returned and he brought a friend", "n": 9,
                  "date": "2026-06-14", "to": "Roommates 🏠", "group": True},
        "heart": {"text": "so proud of you, go crush it tomorrow", "n": 6, "date": "2026-09-08",
                  "to": "Ski Trip 2026 🎿", "group": True}},
    "haha": {
        "funny_count": [
            {"name": "Jordan Reyes", "n": 214, "denom": 1688, "rate": 12.68,
             "line": "i didn't lose the car, i just don't know where it is"},
            {"name": "Maya Chen", "n": 187, "denom": 2394, "rate": 7.81,
             "line": "my plant is thriving and honestly it's the only thing in my life that is"},
            {"name": "Sam Okafor", "n": 96, "denom": 871, "rate": 11.02,
             "line": "the group project is going great, i am the group"},
            {"name": "Priya Patel", "n": 81, "denom": 1251, "rate": 6.47},
            {"name": "Lena Fischer", "n": 40, "denom": 590, "rate": 6.78}],
        "funny_rate": [{"name": "Jordan Reyes", "n": 214, "denom": 1688, "rate": 12.68}],
        "fans_count": [{"name": "Maya Chen", "n": 233, "denom": 2210, "rate": 10.54},
                       {"name": "Jordan Reyes", "n": 160, "denom": 1530, "rate": 10.46},
                       {"name": "Priya Patel", "n": 98, "denom": 1102, "rate": 8.89}],
        "fans_rate": [{"name": "Maya Chen", "n": 233, "denom": 2210, "rate": 10.54}],
        "edges": 3311, "unlinked": 12, "android_laughs": 41, "android_credited": 38},
}

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "preview.html"
    with open(out, "w", encoding="utf-8") as f:
        f.write(render_html(stats))
    print(f"wrote {out}")
