"""Build partner pages and staff data from Primarius CSV exports.

Reads data/*.csv (read-only) and writes:
  site/data/food.json
  site/data/p/<token>.json   (one per partner)
  staff/data.js              (window.STAFF_DATA = {...})
  staff/partner_links.csv

Python 3 stdlib only. See SPEC.md for the exact data contract.
Usage: python build.py [--data data] [--site site] [--staff staff]
"""
import argparse
import csv
import datetime as dt
import hashlib
import hmac
import json
import os
import shutil
import sys
from collections import Counter

AS_OF = "2026-12-11"
WINDOW_DAYS = 7
DEFAULT_SECRET = "demo-secret-change-me"

CAT_KEYS = {
    "Produce": "produce",
    "Dairy": "dairy",
    "Bakery": "bakery",
    "Deli / prepared": "deli",
    "Meat / protein": "protein",
    "Frozen prepared": "frozen",
    "Dry grocery": "dry",
    "Beverages": "drinks",
    "Non-food / mixed goods": "nonfood",
    "Unsorted": "unsorted",
}
STORAGE_KEYS = {"Dry": "dry", "Refrigerated": "cold", "Frozen": "frozen"}
STATUS_KEYS = {
    "Entered": "received",
    "Reviewed": "reviewed",
    "Released": "released",
    "Picked": "packed",
    "Confirmed": "delivered",
}
REASON_KEYS = {
    "Not enough on hand at processing": "not_enough",
    "Not available at processing": "not_available",
    "Pick came up short": "pick_short",
}
CHANGE_RESULTS = {"reduced", "removed", "short", "added", "placeholder"}
LOW_STOCK_MAX = 10


# ---------- small helpers ----------

def read_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def blank(v):
    v = (v or "").strip()
    return v if v else None


def to_int(v):
    """Whole number from an export cell; blank or unreadable ("N/A") -> None. "1,200" -> 1200."""
    f = to_float(v)
    return None if f is None else int(round(f))


def to_float(v):
    v = blank(v)
    if v is None:
        return None
    try:
        return float(v.replace(",", "").replace("$", ""))
    except ValueError:
        return None


def make_token(partner_id, secret=None):
    if secret is None:
        secret = os.environ.get("PARTNER_LINK_SECRET") or DEFAULT_SECRET
    return hmac.new(secret.encode("utf-8"), partner_id.encode("utf-8"),
                    hashlib.sha256).hexdigest()[:16]


def status_key(status):
    return STATUS_KEYS.get((status or "").strip())


def result_key(line_result):
    r = (line_result or "").strip().lower()
    if not r:
        return "pending"
    if r == "ok":
        return "ok"
    if r.startswith("reduced"):
        return "reduced"
    if r.startswith("removed"):
        return "removed"
    if r.startswith("short"):
        return "short"
    if r.startswith("added"):
        return "added"
    if r.startswith("placeholder"):
        return "placeholder"
    return "pending"


def reason_key(reason):
    return REASON_KEYS.get((reason or "").strip())


def window_start(as_of=None, days=WINDOW_DAYS):
    as_of = as_of or AS_OF
    return (dt.date.fromisoformat(as_of) - dt.timedelta(days=days)).isoformat()


def split_days(v):
    v = blank(v)
    if v is None:
        return []
    return [d.strip() for d in v.split(",") if d.strip()]


# ---------- builders ----------

def build_food(food_rows):
    items = []
    for r in food_rows:
        avail = to_int(r.get("cases_available"))
        cat = (r.get("category") or "").strip()
        storage = (r.get("storage") or "").strip()
        items.append({
            "code": r["item_code"].strip(),
            "desc_raw": blank(r.get("description")),
            "category": cat or None,
            "cat_key": CAT_KEYS.get(cat, "unsorted"),
            "storage": storage or None,
            "storage_key": STORAGE_KEYS.get(storage, "dry"),
            "packing": blank(r.get("packing")),
            "weight_per_case_lb": to_float(r.get("weight_per_case_lb")),
            "cases_available": avail,
            "price_per_case": to_float(r.get("price_per_case")),
            "no_cost": (r.get("no_cost_to_partner") or "").strip().lower() == "yes",
            "limit": to_int(r.get("limit_per_agency_cases")),
            "low_stock": avail is not None and avail <= LOW_STOCK_MAX,
        })
    return {"as_of": AS_OF, "items": items}  # AS_OF may be overridden by --as-of


def build_line(r):
    ordered = to_int(r.get("cases_ordered"))
    released = to_int(r.get("cases_released"))
    picked = to_int(r.get("cases_picked"))
    return {
        "code": r["item_code"].strip(),
        "desc_raw": blank(r.get("description")),
        "cases_ordered": ordered,
        "cases_released": released,
        "cases_picked": picked,
        "result_key": result_key(r.get("line_result")),
        "reason_key": reason_key(r.get("removal_reason")),
    }


def compute_changes(lines):
    changes = []
    for ln in lines:
        rk = ln["result_key"]
        if rk not in CHANGE_RESULTS:
            continue
        to = ln["cases_picked"] if ln["cases_picked"] is not None else ln["cases_released"]
        frm = None if rk == "added" else ln["cases_ordered"]
        # Export says "reduced"/"short" but the case count did not drop (e.g. 1 -> 1): the change is
        # inside the case or unknown. Never tell a partner "1 -> 1 cases"; to=None makes the pages say "ask us".
        if rk in ("reduced", "short") and frm is not None and to is not None and to >= frm:
            to = None
        changes.append({
            "code": ln["code"],
            "desc_raw": ln["desc_raw"],
            "result_key": rk,
            "from": frm,
            "to": to,
            "reason_key": ln["reason_key"],
        })
    return changes


def index_windows(sheet_rows):
    """order_no -> window dict, Delivery stops only (latest date wins)."""
    out = {}
    for r in sheet_rows:
        if (r.get("stop_type") or "").strip() != "Delivery":
            continue
        no = blank(r.get("order_no"))
        if not no:
            continue
        w = {
            "date": blank(r.get("date")),
            "window": blank(r.get("window_given")),
            "note": blank(r.get("handwritten_note")),
            "who": blank(r.get("who")),
        }
        if no not in out or (w["date"] or "") >= (out[no]["date"] or ""):
            out[no] = w
    return out


def build_orders(order_rows, line_rows, sheet_rows, as_of=None):
    """Returns partner_id -> list of order dicts (in window, newest first)."""
    as_of = as_of or AS_OF
    start = window_start(as_of)
    lines_by_order = {}
    for r in line_rows:
        no = blank(r.get("order_no"))
        if no:
            lines_by_order.setdefault(no, []).append(build_line(r))
    windows = index_windows(sheet_rows)
    by_partner = {}
    for r in order_rows:
        req = blank(r.get("requested_date"))
        if req is None or req < start:
            continue
        no = blank(r.get("order_no"))
        pid = blank(r.get("partner_id"))
        if not no or not pid:
            continue
        lines = lines_by_order.get(no, [])
        win = windows.get(no)
        # Guard against a mis-keyed order number on a delivery sheet: never show another partner's window.
        if win and win.get("who") and win["who"] != pid:
            win = None
        if win:
            win = {k: win[k] for k in ("date", "window", "note")}
        by_partner.setdefault(pid, []).append({
            "order_no": no,
            "requested_date": req,
            "delivery_or_pickup": blank(r.get("delivery_or_pickup")),
            "time_chosen": blank(r.get("time_partner_chose")),
            "status": blank(r.get("status")),
            "status_key": status_key(r.get("status")),
            "comment": blank(r.get("comment_box")),
            "lines": lines,
            "changes": compute_changes(lines),
            "window": win,
        })
    for orders in by_partner.values():
        orders.sort(key=lambda o: (o["requested_date"], o["order_no"]), reverse=True)
    return by_partner


def build_partners(partner_rows, orders_by_partner, secret=None, as_of=None):
    """Returns list of partner page dicts (with token) for every partner."""
    as_of = as_of or AS_OF
    info = {blank(r.get("partner_id")): r for r in partner_rows if blank(r.get("partner_id"))}
    ids = sorted(set(info) | set(orders_by_partner))
    out = []
    for pid in ids:
        r = info.get(pid, {})
        out.append({
            "token": make_token(pid, secret),
            "page": {
                "partner_id": pid,
                "type": blank(r.get("type")),
                "town": blank(r.get("town")),
                "gets_food_by": blank(r.get("gets_food_by")),
                "distribution_days": split_days(r.get("distribution_days")),
                "as_of": as_of,
                "orders": orders_by_partner.get(pid, []),
            },
        })
    return out


def build_call_reasons(call_rows):
    c = Counter(blank(r.get("reason")) for r in call_rows)
    c.pop(None, None)
    return [[k, v] for k, v in sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))]


# Call reason -> what handles it now. First match wins; anything else -> "other".
CALL_BUCKETS = [
    ("change_request", ("change an order", "change my order", "add an item", "remove an item",
                        "more protein", "more milk", "can i get more")),
    ("page", ("truck", "delivery time", "disappeared", "what changed", "short", "order status",
              "status of my order", "what is this item")),
]


def call_bucket(reason):
    r = (reason or "").strip().lower()
    for bucket, words in CALL_BUCKETS:
        if any(w in r for w in words):
            return bucket
    return "other"


def build_call_stats(call_rows):
    """Illustrative call log -> {total, answerable_by_page, change_requests, other, by_reason: [[reason, n, bucket]]}."""
    by_reason = [[k, v, call_bucket(k)] for k, v in build_call_reasons(call_rows)]
    return {
        "total": sum(v for _, v, _b in by_reason),
        "answerable_by_page": sum(v for _, v, b in by_reason if b == "page"),
        "change_requests": sum(v for _, v, b in by_reason if b == "change_request"),
        "other": sum(v for _, v, b in by_reason if b == "other"),
        "by_reason": by_reason,
        "illustrative": True,
    }


def link_for(token):
    return "order.html?k=" + token


def join_url(base, path):
    """Join a public base URL and a relative path with exactly one slash. Empty base -> relative path."""
    base = (base or "").strip()
    return (base.rstrip("/") + "/" + path.lstrip("/")) if base else path


# ---------- main ----------

def write_json(path, obj):
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))


REQUIRED_COLUMNS = {
    "p3_available_food_list.csv": ["item_code", "description", "category", "storage", "packing",
                                   "weight_per_case_lb", "cases_available", "price_per_case",
                                   "no_cost_to_partner", "limit_per_agency_cases"],
    "p3_orders.csv": ["order_no", "partner_id", "requested_date", "delivery_or_pickup",
                      "time_partner_chose", "status", "comment_box"],
    "p3_order_lines.csv": ["order_no", "item_code", "description", "cases_ordered", "cases_released",
                           "cases_picked", "line_result", "removal_reason"],
    "p3_delivery_sheets.csv": ["date", "stop_type", "order_no", "window_given", "handwritten_note"],
    "shared_partners.csv": ["partner_id", "type", "town", "gets_food_by", "distribution_days"],
}


class ExportError(Exception):
    """An export file is missing or its columns changed. Message is written for staff."""


def read_export(data_dir, name):
    path = os.path.join(data_dir, name)
    if not os.path.exists(path):
        raise ExportError("Missing export file: %s. Save it into the %s folder (see docs/RUNBOOK.md Step 1)."
                          % (name, data_dir))
    rows = read_csv(path)
    with open(path, newline="", encoding="utf-8-sig") as f:
        header = next(csv.reader(f), [])
    missing = [c for c in REQUIRED_COLUMNS.get(name, []) if c not in header]
    if missing:
        raise ExportError("Export %s is missing column(s): %s. The portal export may have changed; "
                          "do not rename columns by hand - escalate (docs/RUNBOOK.md)." % (name, ", ".join(missing)))
    return rows


def write_staff_i18n(site_dir, staff_dir):
    """Copy partner-facing message/label strings for every language into staff/i18n.js (file:// safe)."""
    i18n_dir = os.path.join(site_dir, "i18n")
    out = {}
    prefixes = ("msg.", "item.", "result.", "reason.", "status.", "ui.")
    for fn in sorted(os.listdir(i18n_dir)) if os.path.isdir(i18n_dir) else []:
        if fn.endswith(".json"):
            with open(os.path.join(i18n_dir, fn), encoding="utf-8") as f:
                d = json.load(f)
            out[fn[:-5]] = {k: v for k, v in d.items() if k.startswith(prefixes)}
    with open(os.path.join(staff_dir, "i18n.js"), "w", encoding="utf-8", newline="\n") as f:
        f.write("// Generated by build.py from site/i18n/*.json. Do not edit.\n")
        f.write("window.STAFF_I18N = ")
        json.dump(out, f, ensure_ascii=False, indent=1)
        f.write(";\n")
    return sorted(out)


def run(data_dir="data", site_dir="site", staff_dir="staff", secret=None, quiet=False):
    food_rows = read_export(data_dir, "p3_available_food_list.csv")
    order_rows = read_export(data_dir, "p3_orders.csv")
    line_rows = read_export(data_dir, "p3_order_lines.csv")
    sheet_rows = read_export(data_dir, "p3_delivery_sheets.csv")
    partner_rows = read_export(data_dir, "shared_partners.csv")
    calls_path = os.path.join(data_dir, "p3_partner_calls_ILLUSTRATIVE.csv")
    call_rows = read_csv(calls_path) if os.path.exists(calls_path) else []

    food = build_food(food_rows)
    orders_by_partner = build_orders(order_rows, line_rows, sheet_rows)
    partners = build_partners(partner_rows, orders_by_partner, secret)

    # site/data
    site_data = os.path.join(site_dir, "data")
    p_dir = os.path.join(site_data, "p")
    if os.path.isdir(p_dir):
        shutil.rmtree(p_dir)  # stale tokens must vanish
    os.makedirs(p_dir, exist_ok=True)
    write_json(os.path.join(site_data, "food.json"), food)
    for p in partners:
        write_json(os.path.join(p_dir, p["token"] + ".json"), p["page"])

    # staff
    os.makedirs(staff_dir, exist_ok=True)
    sugg_path = os.path.join(staff_dir, "comment_suggestions.json")
    suggestions = []
    if os.path.exists(sugg_path):
        with open(sugg_path, encoding="utf-8") as f:
            suggestions = json.load(f)
    staff_partners = []
    for p in partners:
        pg = p["page"]
        staff_partners.append({
            "partner_id": pg["partner_id"],
            "type": pg["type"],
            "town": pg["town"],
            "gets_food_by": pg["gets_food_by"],
            "distribution_days": pg["distribution_days"],
            "link": link_for(p["token"]),
            "orders": pg["orders"],
        })
    base = os.environ.get("SITE_BASE_URL", "").strip()
    staff_data = {
        "as_of": AS_OF,
        "site_base_url": base,
        "partners": staff_partners,
        "comment_suggestions": suggestions,
        "food": {i["code"]: {"desc_raw": i["desc_raw"], "cases_available": i["cases_available"],
                             "limit": i["limit"], "packing": i["packing"]} for i in food["items"]},
        "call_reasons": build_call_reasons(call_rows),
        "call_stats": build_call_stats(call_rows),
    }
    with open(os.path.join(staff_dir, "data.js"), "w", encoding="utf-8", newline="\n") as f:
        f.write("// Generated by build.py. Do not edit. Local staff use only.\n")
        f.write("window.STAFF_DATA = ")
        json.dump(staff_data, f, ensure_ascii=False, indent=1)
        f.write(";\n")

    write_staff_i18n(site_dir, staff_dir)

    with open(os.path.join(staff_dir, "partner_links.csv"), "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(["partner_id", "link"])
        for p in partners:
            w.writerow([p["page"]["partner_id"], join_url(base, link_for(p["token"]))])

    n_orders = sum(len(v) for v in orders_by_partner.values())
    summary = {
        "food_items": len(food["items"]),
        "partner_files": len(partners),
        "partners_with_orders": len(orders_by_partner),
        "orders_in_window": n_orders,
        "changes": sum(len(o["changes"]) for v in orders_by_partner.values() for o in v),
        "comment_suggestions": len(suggestions),
    }
    if not quiet:
        print("build.py  as_of=%s  window from %s" % (AS_OF, window_start()))
        for k, v in summary.items():
            print("  %-22s %d" % (k, v))
    return summary


def default_data_dir():
    """Real exports go in exports/ (git-ignored). Fall back to the invented sample data in data/."""
    return "exports" if os.path.isdir("exports") else "data"


def main(argv=None):
    global AS_OF
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--data", default=None, help="folder with the CSV exports (default: exports/ if present, else sample data/)")
    ap.add_argument("--as-of", default=None, help="export date YYYY-MM-DD (default: today if using exports/, else 2026-12-11 for the sample)")
    ap.add_argument("--site", default="site", help="public site folder")
    ap.add_argument("--staff", default="staff", help="local staff folder")
    a = ap.parse_args(argv)
    data_dir = a.data or default_data_dir()
    if a.as_of:
        AS_OF = a.as_of
    elif os.path.basename(os.path.normpath(data_dir)) != "data":  # real exports: today; sample data/: its export date
        import datetime
        AS_OF = datetime.date.today().isoformat()
    secret = os.environ.get("PARTNER_LINK_SECRET")
    if not secret or secret == DEFAULT_SECRET:
        print("WARNING: PARTNER_LINK_SECRET is not set - using the public demo secret. Anyone could work out "
              "partner links. Fine for the sample demo; set a private secret before publishing real data "
              "(docs/RUNBOOK.md, Prerequisites).", file=sys.stderr)
    print("Reading exports from: %s/" % data_dir)
    try:
        run(data_dir, a.site, a.staff)
    except ExportError as e:
        print("STOP: " + str(e), file=sys.stderr)
        return 2
    except Exception as e:  # anything odd in an export: plain message, not a stack trace
        print("STOP: build failed while reading the exports (%s: %s). Nothing was published. "
              "Check the export files, or escalate with this message (docs/RUNBOOK.md)." % (type(e).__name__, e),
              file=sys.stderr)
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
