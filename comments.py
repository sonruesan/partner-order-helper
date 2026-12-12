"""Comment box -> suggested order lines for staff to tick.

Reads data/p3_orders.csv (comment_box), data/p3_order_lines.csv and
data/p3_available_food_list.csv, writes staff/comment_suggestions.json
(schema: SPEC.md "Comment suggestions schema").

    python comments.py            rules only (stdlib, offline)
    python comments.py --claude   rules, then send ONLY the comments the rules
                                  marked "unknown" to Claude (needs env
                                  ANTHROPIC_API_KEY; model claude-haiku-5-5).

Nothing here is sent anywhere except in --claude mode, and then only the
comment text and the public food list -- never order numbers or partner IDs.
A person approves every suggestion; this file never changes an order.
"""
import csv
import difflib
import json
import math
import os
import re
import sys
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
OUT = os.path.join(HERE, "staff", "comment_suggestions.json")

MODEL = "claude-haiku-5-5"
API_URL = "https://api.anthropic.com/v1/messages"
API_VERSION = "2026-10-21"

KINDS = ("add", "swap", "remove", "question", "delivery_note",
         "repeat_order", "call_back", "unknown")

# item keyword -> item code. Keys are normalized (lowercase, no accents).
ITEM_WORDS = {
    "milk": "D2001", "leche": "D2001",
    "produce": "M3000", "verdura": "M3000", "verduras": "M3000",
    "frutas": "M3000",
    "egg": "D2020", "eggs": "D2020", "huevo": "D2020", "huevos": "D2020",
    "bread": "B3001", "pan": "B3001",
    "turkey": "F5020", "turkeys": "F5020", "pavo": "F5020", "pavos": "F5020",
    "diaper": "N9005", "diapers": "N9005", "panal": "N9005", "panales": "N9005",
    "protein": "F5001", "meat": "F5001", "proteina": "F5001", "carne": "F5001",
    "oats": "G7035", "avena": "G7035",
}
RICE_CODES = ("G7001", "G7002")
PASTA_CODE = "G7011"
OATS_CODE = "G7035"
MIXED_CODE = "N9001"
MILK_CODE = "D2001"
HALF_MILK_CODE = "D2002"   # MILK 1/2 GAL, 9 per case
EGGS_CODE = "D2020"
TURKEY_CODE = "F5020"
PAID_CODES = {"G7001", "G7010", "G7005"}
# items whose case holds several units: code -> (units per case, unit name)
PER_CASE = {MILK_CODE: (4, "gal"), EGGS_CODE: (15, "dozen"), TURKEY_CODE: (4, "turkeys"),
            HALF_MILK_CODE: (9, "half-gallons")}
# swap vocabulary: word -> group; group -> (default code, paid alternative)
SWAP_WORDS = {"rice": "rice", "arroz": "rice", "pasta": "pasta", "noodles": "pasta",
              "beans": "beans", "frijoles": "beans", "frijol": "beans"}
SWAP_GROUPS = {"rice": ("G7002", "G7001"), "pasta": ("G7011", "G7010"),
               "beans": ("G7006", "G7005")}

NUM_WORDS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
    "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
    "twenty": 20, "uno": 1, "una": 1, "dos": 2, "tres": 3, "cuatro": 4,
    "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9, "diez": 10,
    "once": 11, "doce": 12, "veinte": 20,
}
GAL_WORDS = {"gal", "gals", "gallon", "gallons", "galon", "galones"}
BOX_WORDS = {"box", "boxes", "bx", "bxs", "caja", "cajas"}
DOZEN_WORDS = {"dz", "doz", "dozen", "docena", "docenas"}
CASE_WORDS = {"case", "cases", "cs", "caja", "cajas"}
HALF_WORDS = {"half", "medio", "media"}
NEGATIONS = {"no", "not", "sin", "nothing"}
# words fuzzy-matched for typos (e.g. "diapres", "turkies", "lech")
FUZZY_VOCAB = sorted(set(ITEM_WORDS) | set(SWAP_WORDS))


# ---------------------------------------------------------------- loading
def _clean_row(r):
    """Strip whitespace; None (short row) -> ""; drop overflow cells (key None)."""
    return {k.strip(): (v.strip() if isinstance(v, str) else "")
            for k, v in r.items() if k is not None}


def _read_csv(name, data_dir=DATA):
    with open(os.path.join(data_dir, name), newline="", encoding="utf-8-sig") as f:
        return [_clean_row(r) for r in csv.DictReader(f)]


def _code(r):
    return (r.get("item_code") or "").strip().upper()


def _int_or_none(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


def load_food(data_dir=DATA):
    food = {}
    for r in _read_csv("p3_available_food_list.csv", data_dir):
        code = _code(r)
        if not code:
            continue
        food[code] = {
            "desc_raw": r.get("description", ""),
            "packing": r.get("packing", ""),
            "storage": r.get("storage", ""),
            "weight_per_case_lb": r.get("weight_per_case_lb"),
            "cases_available": _int_or_none(r.get("cases_available")) or 0,
            "limit": _int_or_none(r.get("limit_per_agency_cases")),
        }
    return food


def load_order_lines(data_dir=DATA):
    lines = {}
    for r in _read_csv("p3_order_lines.csv", data_dir):
        if not r.get("order_no") or not _code(r):
            continue
        r["item_code"] = _code(r)
        lines.setdefault(r["order_no"], []).append(r)
    return lines


def load_orders(data_dir=DATA):
    return [r for r in _read_csv("p3_orders.csv", data_dir) if r.get("order_no")]


# ---------------------------------------------------------------- text utils
def normalize(text):
    t = unicodedata.normalize("NFKD", text or "")
    t = "".join(c for c in t if not unicodedata.combining(c))
    return t.lower().strip()


def tokens(text):
    """Words and numbers; 'x6' -> 'x', '6'; '(8' -> '8'; '1/2', '1.5' kept whole."""
    return re.findall(r"\d+(?:[./]\d+)?|[a-z]+", text)


def is_num(tok):
    return bool(re.fullmatch(r"\d+(?:[./]\d+)?", tok))


def num_value(tok):
    """'8' -> 8, '1.5' -> 1.5, '1/2' -> 0.5 (None for 'n/0')."""
    if "/" in tok:
        a, b = tok.split("/")
        return int(a) / int(b) if int(b) else None
    if "." in tok:
        return float(tok)
    return int(tok)


def fmt_num(q):
    return str(int(q)) if q == int(q) else f"{q:g}"


def fix_typo(tok):
    if tok in ITEM_WORDS or len(tok) < 4:
        return tok
    m = difflib.get_close_matches(tok, FUZZY_VOCAB, n=1, cutoff=0.8)
    return m[0] if m else tok


def norm_tokens(text):
    return [fix_typo(t) for t in tokens(normalize(text))]


def has(text, pattern):
    return re.search(pattern, text) is not None


# ---------------------------------------------------------------- helpers
def stock_warnings(code, cases, food, existing=0):
    """Limit / availability warnings for adding `cases` of `code`."""
    w = []
    item = food.get(code)
    if not item or cases <= 0:
        return w
    total = cases + existing
    if item["limit"] is not None and total > item["limit"]:
        extra = f" (order already has {existing})" if existing else ""
        w.append(f"over agency limit {item['limit']}{extra}")
    if cases > item["cases_available"]:
        w.append(f"only {item['cases_available']} cases available")
    return w


def existing_cases(order_lines, code):
    n = 0
    for r in order_lines:
        if _code(r) == code:
            n += _int_or_none(r.get("cases_ordered")) or 0
    return n


def stock_hint(code, food):
    item = food.get(code)
    if not item:
        return "not on the food list this week"
    lim = f", limit {item['limit']} per agency" if item["limit"] is not None else ""
    if item["cases_available"] <= 0:
        return f"{item['desc_raw']}: none available{lim}"
    return (f"{item['desc_raw']}: {item['cases_available']} cases of "
            f"{item['packing']} available{lim}")


def suggestion(order, kind, lines=None, warnings=None, confidence="high",
               source="rules", reply_key=None):
    return {
        "order_no": order.get("order_no"),
        "partner_id": order.get("partner_id"),
        "comment": order.get("comment_box") or "",
        "kind": kind,
        "lines": lines or [],
        "warnings": warnings or [],
        "confidence": confidence,
        "source": source,
        "reply_key": reply_key,
    }


# ---------------------------------------------------------------- quantity parsing
FAMILIES_RE = re.compile(r"(?:\b(?:4|for|para)\s+)?(?:about|around|our|enough\s+for\s+)?\s*\b(\d+)\s*fam\w*")
# "." and "/" split pieces only when not between two digits ("1/2", "1.5" stay whole)
SPLIT_RE = re.compile(r"[,+&;!]|(?<!\d)[./]|[./](?!\d)|\band\b|\balso\b|\bplus\b|\by\b|\bthen\b")


def parse_items(text):
    """Return ([(code, qty_or_None, unit_or_None)], families_or_None).

    Splits on separators, then inside each piece matches every item word to
    the nearest unused number. qty may be a float ("1.5", "1/2"). unit is
    gal | halfgal | case | box | dozen | None. An item word right after
    "no"/"not"/"sin" is skipped ("no turkeys")."""
    t = normalize(text)
    fam = None
    m = FAMILIES_RE.search(t)
    if m:
        fam = int(m.group(1))
        t = FAMILIES_RE.sub(" ", t)
    found = {}
    order = []
    for piece in SPLIT_RE.split(t):
        toks = [fix_typo(x) for x in tokens(piece)]
        items = [(i, ITEM_WORDS[x]) for i, x in enumerate(toks)
                 if x in ITEM_WORDS and not (i and toks[i - 1] in NEGATIONS)]
        nums = []
        for i, x in enumerate(toks):
            if is_num(x):
                v = num_value(x)
                if v:
                    nums.append((i, v))
            elif x in NUM_WORDS:
                nums.append((i, NUM_WORDS[x]))
        units = {i: x for i, x in enumerate(toks)}
        tokset = set(toks)
        pairs = sorted(((abs(ii - ni), ii, ni, code, val)
                        for ii, code in items for ni, val in nums))
        used_i, used_n, got = set(), set(), {}
        for _, ii, ni, code, val in pairs:
            if ii in used_i or ni in used_n:
                continue
            used_i.add(ii)
            used_n.add(ni)
            near = {units.get(ni + 1), units.get(ni - 1), units.get(ii + 1), units.get(ii - 1)}
            unit = ("gal" if near & GAL_WORDS or (code == MILK_CODE and tokset & GAL_WORDS)
                    else "case" if near & CASE_WORDS
                    else "box" if near & BOX_WORDS
                    else "dozen" if near & DOZEN_WORDS else None)
            got[ii] = (code, val, unit)
        for ii, code in items:
            code, val, unit = got.get(ii, (code, None, None))
            # half-gallon milk: "1/2 gallon milk", "6 half gallons", "medio galon"
            if code == MILK_CODE and tokset & GAL_WORDS and (tokset & HALF_WORDS or val == 0.5):
                unit = "halfgal"
                if val == 0.5:
                    val = None  # "1/2" is the jug size, not how many
            if code in found:
                if found[code][0] is None and val is not None:
                    found[code] = (val, unit)
                continue
            found[code] = (val, unit)
            order.append(code)
    return [(c, found[c][0], found[c][1]) for c in order], fam


def to_line(code, qty, unit, food, fam=None):
    """Turn a parsed item into (line, confidence)."""
    if code == MILK_CODE and unit == "halfgal":
        code = HALF_MILK_CODE
        if qty is None:
            return {"item_code": code, "cases": 1,
                    "why": "half-gallon milk (9 per case); how many not clear"}, "low"
        cases = math.ceil(qty / 9)
        return {"item_code": code, "cases": cases,
                "why": f"{fmt_num(qty)} half-gallons / 9 per case (check)"}, "low"
    if qty is None:
        why = "quantity not given"
        if fam:
            why += f" ({fam} families)"
        return {"item_code": code, "cases": 1, "why": why}, "low"
    frac = qty != int(qty)
    q = fmt_num(qty)
    sure = "low" if frac else "high"
    if code == MILK_CODE and unit == "gal":
        per = 4
        cases = math.ceil(qty / per)
        why = f"{q} gal / {per} gal per case" + ("" if qty % per == 0 else " (rounded up)")
        return {"item_code": code, "cases": cases, "why": why}, sure
    if code == EGGS_CODE and unit == "dozen":
        cases = math.ceil(qty / 15)
        return {"item_code": code, "cases": cases, "why": f"{q} dozen / 15 dz per case"}, sure
    if code == "M3000":
        return {"item_code": code, "cases": math.ceil(qty), "why": f"{q} boxes"}, sure
    if unit == "case":
        return {"item_code": code, "cases": math.ceil(qty), "why": f"{q} cases"}, sure
    if code in PER_CASE:
        per, name = PER_CASE[code]
        cases = math.ceil(qty / per)
        return {"item_code": code, "cases": cases,
                "why": f"unit not clear ({q} what?); if {q} {name}: {per} per case"}, "low"
    return {"item_code": code, "cases": math.ceil(qty), "why": f"{q} cases"}, \
        "low" if frac else "medium"


# ---------------------------------------------------------------- classifiers
SWAP_RE = (r"\bswap|\bswitch|\breplace|\binstead\b|in place of|->|=>|\b(?:rice|arroz) out|"
           r"\bnot (?:rice|arroz)|\b(?:rice|arroz) for\b|cambiar|en vez de|en lugar de")
SWAP_REVERSE_RE = (r"\binstead of\b|\bin place of\b|\brather than\b|\bnot\b|"
                   r"\ben vez de\b|\ben lugar de\b")
SWAP_FORWARD_RE = r"\b(?:for|with|to|into|por)\b|->|=>"
REMOVE_RE = (r"\bcancel|\btake\b(?:\s+\S+){0,3}\s+off\b|take off|\bremove|\bdelete|"
             r"quitar|\bquit[ae]\b|\bsac[ae]\b|cancelar|\bno (?:more )?(?:oats|avena)")
CALL_RE = r"\bcall\b|\bllam|\bphone me|\btext me"
REPEAT_RE = r"same (?:order )?as last|\brepeat\b|same order|lo mismo|igual que"
DELIVERY_RE = (r"volunteer|\bnoon\b|before \d|\bbefore 1[01]|freezer|frozen|congelad|"
               r"\bvoluntari|deliver(?:y)? (?:before|after)|loading dock|\bvan\b only")
QUESTION_RE = (r"\?|^(?:any|do|does|did|how|what|is|are|have|has|still|can you tell)\b|"
               r"\bdo (?:you|u) (?:have|still)|\bhow (?:big|many|much|tall)|\bwhat size|"
               r"\bdimensions|\bsize of|\bany \w+ left|\b\w+ left\b|(?<!si )\btienen\b|\bhay\b")
ADD_RE = (r"\bneed|\badd\b|\bplease\b|\bpls\b|\bplz\b|\bcan we get|\bcould we get|"
          r"\bsend\b|\bmore\b|\blooking for|\bwant|necesit|por favor|quisier|"
          r"\bthank|\bthx|gracias|\bwe need|\bneeded")
NOTE_WARNINGS = {
    "call_back": "also asks for a call: call partner",
    "repeat_order": "also asks to repeat last order: check last order",
    "delivery_note": "also a delivery/freezer note: pass to Transportation",
}


def swap_direction(t):
    """Find what to take off and what to put on in a swap note.

    Returns (old_group, new_group, clear) or None if fewer than two different
    swap items are named. Groups are SWAP_WORDS groups or plain item codes."""
    mentions = []
    for m in re.finditer(r"[a-z]+", t):
        w = fix_typo(m.group(0))
        g = SWAP_WORDS.get(w) or ITEM_WORDS.get(w)
        if g and not (mentions and mentions[-1][0] == g):
            mentions.append((g, m.start(), m.end()))
    groups = []
    for g, a, b in mentions:
        if g not in [x[0] for x in groups]:
            groups.append((g, a, b))
    if len(groups) < 2:
        return None
    (ga, sa, ea), (gb, sb, eb) = groups[0], groups[1]
    between, before, after = t[ea:sb], t[max(0, sa - 30):sa], t[eb:]
    if re.search(SWAP_REVERSE_RE, between):
        return gb, ga, True                     # "pasta instead of rice"
    if (re.search(r"\b(?:no|sin|not)\s+(?:\w+\s+)?$", before)        # "no rice ... pasta"
            or re.search(SWAP_REVERSE_RE + r"\s*(?:the|el|la|los|las)?\s*$", before)
            or re.match(r"\s*(?:out|fuera)\b", between)               # "rice out, pasta in"
            or re.match(r"\s*(?:instead|en su lugar)\b", after)):
        return ga, gb, True
    if re.search(SWAP_FORWARD_RE, between):
        return ga, gb, True                     # "swap rice for pasta", "arroz por pasta"
    return ga, gb, False


def classify_swap(order, t, food, lines_here):
    found = swap_direction(t)
    if not found:
        return suggestion(order, "unknown",
                          warnings=["swap note but what to swap is not clear"], confidence="low")
    old, new, clear = found
    old_codes = SWAP_GROUPS.get(old, (old,))
    new_codes = SWAP_GROUPS.get(new, (new,))
    rows = [r for r in lines_here if _code(r) in old_codes]
    # rice/beans: match the paid (G7001/G7005) item if the line taken off was paid
    new_code = new_codes[0]
    if new in ("rice", "beans") and rows and all(_code(r) in PAID_CODES for r in rows):
        new_code = new_codes[-1]
    out, warns = [], []
    if not clear:
        warns.append("swap direction not clear - read as first item out, second in; check")
    if new == "beans":
        warns.append("beans: dry pinto G7005 or canned G7006 - check which")
    if rows:
        total = 0
        for r in rows:
            n = _int_or_none(r.get("cases_ordered")) or _int_or_none(r.get("cases_released")) or 0
            total += n
            out.append({"item_code": _code(r), "cases": -n,
                        "why": f"take off {r.get('description', '')} ({n} cases on this order)"})
        out.append({"item_code": new_code, "cases": total,
                    "why": f"{new} in place of {old}, same {total} cases"})
        warns += stock_warnings(new_code, total, food, existing_cases(lines_here, new_code))
        if not clear or new == "beans":
            conf = "low"
        elif (old, new) == ("rice", "pasta"):
            conf = "high"
        else:
            conf = "medium"
    else:
        out.append({"item_code": new_code, "cases": 1, "why": "quantity not given"})
        warns.append(f"no {old} line found on this order")
        conf = "low"
    return suggestion(order, "swap", out, warns, conf)


def classify_remove(order, t, text, toks, tokset, lines_here):
    """Return a remove suggestion, or None if no item is named."""
    target = [OATS_CODE] if {"oats", "avena"} & tokset else \
        [c for c in (ITEM_WORDS.get(x) for x in toks) if c]
    if not target:
        return None
    qtys = {c: (q, u) for c, q, u in parse_items(text)[0]}
    out, warns, confs = [], [], []
    for code in dict.fromkeys(target):
        rows = [r for r in lines_here if _code(r) == code]
        if not rows:
            continue
        n = sum(_int_or_none(r.get("cases_ordered")) or 0 for r in rows)
        desc = rows[0].get("description", "")
        qty, unit = qtys.get(code, (None, None))
        if qty is None:
            out.append({"item_code": code, "cases": -n,
                        "why": f"take off {desc} ({n} cases on this order)"})
            confs.append("high")
            continue
        q = fmt_num(qty)
        if code == MILK_CODE and unit == "gal":
            k, why = math.ceil(qty / 4), f"take off {q} gal of {desc} (4 gal per case)"
        else:
            k, why = math.ceil(qty), f"take off {q} cases of {desc}"
        if unit in ("case", "box", "gal") and qty == int(qty):
            confs.append("high")
        else:
            why += " - unit not clear, read as cases"
            confs.append("low")
        if k > n:
            warns.append(f"asks to take off {k} cases of {code} but order has {n}")
            k = n
        out.append({"item_code": code, "cases": -k, "why": why})
    if out:
        conf = "low" if "low" in confs else "high"
        return suggestion(order, "remove", out, warns, conf)
    return suggestion(order, "remove", [],
                      ["no such line on this order - check before changing"], "low")


def classify(order, food, order_lines):
    text = order.get("comment_box") or ""
    t = normalize(text)
    toks = norm_tokens(text)
    tokset = set(toks)
    lines_here = order_lines.get(order.get("order_no"), [])

    # swap (rice <-> pasta, beans, ...): direction read from the wording
    if has(t, SWAP_RE) and set(SWAP_WORDS) & tokset:
        return classify_swap(order, t, food, lines_here)

    # remove oats (or another item), optionally only some cases
    if has(t, REMOVE_RE):
        s = classify_remove(order, t, text, toks, tokset, lines_here)
        if s:
            return s

    # items first: a note that also names food is still an add
    items, fam = parse_items(text)
    mentions_mixed = "mixed goods" in t or ("mixed" in tokset and "pallet" in tokset)
    explicit_add = has(t, r"\badd\b|\bneed|\bcan we get|\bcould we get|necesit|\blooking for|\bsend\b")
    is_question = mentions_mixed or (has(t, QUESTION_RE) and not explicit_add)

    note_kind = ("call_back" if has(t, CALL_RE) else
                 "repeat_order" if has(t, REPEAT_RE) else
                 "delivery_note" if has(t, DELIVERY_RE) else None)
    note_warns = []
    if note_kind == "delivery_note" and has(t, r"freezer|frozen|congelad"):
        frozen = [_code(r) for r in lines_here
                  if normalize(r.get("storage", "")) == "frozen"]
        if frozen:
            note_warns.append("order has frozen items: " + ", ".join(dict.fromkeys(frozen)))
    if note_kind and not (items and not is_question):
        return suggestion(order, note_kind, warnings=note_warns, confidence="high")
    if note_kind:
        note_warns.append(NOTE_WARNINGS[note_kind])

    # questions (an explicit add verb outranks a question mark: "any bread?? add it")
    if is_question:
        codes = [MIXED_CODE] if mentions_mixed else [c for c, _, _ in items]
        if codes:
            out = []
            for code in codes:
                why = stock_hint(code, food)
                if code == MIXED_CODE:
                    item = food.get(code, {})
                    why += (f"; about {item.get('weight_per_case_lb')} lb per pallet; "
                            "size/contents not in food list - check with warehouse")
                out.append({"item_code": code, "cases": 0, "why": why})
            return suggestion(order, "question", out, confidence="high")
        return suggestion(order, "unknown", confidence="low")

    # adds
    if items:
        out, warns, confs = [], [], []
        for code, qty, unit in items:
            line, conf = to_line(code, qty, unit, food, fam)
            out.append(line)
            confs.append(conf)
            warns += stock_warnings(line["item_code"], line["cases"], food,
                                    existing_cases(lines_here, line["item_code"]))
        conf = "low" if "low" in confs else "medium" if "medium" in confs else "high"
        return suggestion(order, "add", out, warns + note_warns, conf)

    return suggestion(order, "unknown", confidence="low")


def build_suggestions(orders, food, order_lines):
    return [classify(o, food, order_lines) for o in orders
            if (o.get("comment_box") or "").strip()]


# ---------------------------------------------------------------- Claude (optional)
SYSTEM_PROMPT = (
    "You read free-text comments that food pantry volunteers typed into an order "
    "form, in English or Spanish, often with typos. For each comment, say what the "
    "warehouse should do. Use ONLY item codes from the food list given. Never invent "
    "quantities: if the comment gives no amount, use cases 1 and confidence \"low\" "
    "with why \"quantity not given\". Milk D2001 is 4 gallons per case (round up). "
    "kind is one of: add, swap, remove, question, delivery_note, repeat_order, "
    "call_back, unknown. For a question, give cases 0 and put a short answer hint in why. "
    "Reply with JSON only, no prose: an array of objects "
    "{\"i\": <comment index>, \"kind\": ..., \"lines\": [{\"item_code\": ..., "
    "\"cases\": <int>, \"why\": ...}], \"confidence\": \"high\"|\"medium\"|\"low\"}."
)


def food_list_text(food):
    rows = ["code | description | packing | cases_available | limit_per_agency"]
    for code, it in sorted(food.items()):
        rows.append(f"{code} | {it['desc_raw']} | {it['packing']} | "
                    f"{it['cases_available']} | {it['limit'] if it['limit'] is not None else ''}")
    return "\n".join(rows)


def call_claude(system, user_text):
    """Send one request; return the reply text. Key only from env.

    Uses the official anthropic SDK if it is installed, else urllib (stdlib)."""
    key = os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise RuntimeError("ANTHROPIC_API_KEY not set")
    try:
        import anthropic  # optional
    except ImportError:
        anthropic = None
    if anthropic is not None:
        client = anthropic.Anthropic(api_key=key)
        msg = client.messages.create(
            model=MODEL, max_tokens=8000, system=system,
            output_config={"effort": "low"},
            messages=[{"role": "user", "content": user_text}],
        )
        if msg.stop_reason == "refusal":
            raise RuntimeError("Claude declined the request")
        return "".join(b.text for b in msg.content if b.type == "text")
    import urllib.request
    body = json.dumps({
        "model": MODEL, "max_tokens": 8000, "system": system,
        "output_config": {"effort": "low"},
        "messages": [{"role": "user", "content": user_text}],
    }).encode("utf-8")
    req = urllib.request.Request(API_URL, data=body, method="POST", headers={
        "x-api-key": key, "anthropic-version": API_VERSION,
        "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    if data.get("stop_reason") == "refusal":
        raise RuntimeError("Claude declined the request")
    return "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text")


def parse_json_array(text):
    m = re.search(r"\[.*\]", text or "", re.S)
    if not m:
        raise ValueError("no JSON array in Claude reply")
    data = json.loads(m.group(0))
    if not isinstance(data, list):
        raise ValueError("Claude reply is not a list")
    return data


def validate_claude_item(item, food, order_lines=None):
    """Check one Claude answer against the food list and the order.

    Returns (kind, lines, warnings, confidence). Invalid codes / cases are
    dropped with a warning. Confidence is capped at "medium". A take-off line
    (negative cases) is kept only if the order has a line for that item."""
    kind = item.get("kind") if item.get("kind") in KINDS else "unknown"
    conf = item.get("confidence") if item.get("confidence") in ("medium", "low") else \
        "medium" if item.get("confidence") == "high" else "low"
    on_order = {_code(r) for r in (order_lines or [])}
    lines, warns = [], []
    for ln in item.get("lines") or []:
        if not isinstance(ln, dict):
            continue
        code = str(ln.get("item_code", "")).strip().upper()
        if code not in food:
            warns.append(f"dropped unknown item code {code or '(blank)'} from Claude")
            continue
        cases = ln.get("cases")
        if isinstance(cases, bool) or not isinstance(cases, (int, float)) or cases != int(cases):
            warns.append(f"dropped {code}: cases not a whole number")
            continue
        cases = int(cases)
        if cases < 0 and code not in on_order:
            warns.append(f"dropped {code}: Claude says take off, but this order has no {code} line")
            continue
        why = str(ln.get("why") or "")[:200]
        lines.append({"item_code": code, "cases": cases, "why": why})
        if kind == "add":
            warns += stock_warnings(code, cases, food)
    if kind == "add" and not lines:
        kind = "unknown"
    return kind, lines, warns, conf


def apply_claude(suggestions, food, call=call_claude, order_lines=None):
    """Re-read the rules' "unknown" items with Claude. Sends comment text and
    the food list only (no order numbers, no partner IDs). order_lines
    ({order_no: [line rows]}) is used locally to check take-off lines."""
    order_lines = order_lines or {}
    todo = [s for s in suggestions if s["kind"] == "unknown"]
    if not todo:
        return suggestions
    numbered = "\n".join(f"{i}: {json.dumps(s['comment'], ensure_ascii=False)}"
                         for i, s in enumerate(todo))
    user = f"Food list:\n{food_list_text(food)}\n\nComments:\n{numbered}"
    reply = call(SYSTEM_PROMPT, user)
    answers = parse_json_array(reply)
    for a in answers:
        if not isinstance(a, dict):
            continue
        i = a.get("i")
        if not isinstance(i, int) or not 0 <= i < len(todo):
            continue
        s = todo[i]
        kind, lines, warns, conf = validate_claude_item(
            a, food, order_lines.get(s["order_no"], []))
        s.update(kind=kind, lines=lines, warnings=warns, confidence=conf, source="claude")
    return suggestions


# ---------------------------------------------------------------- CLI
def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    food = load_food()
    order_lines = load_order_lines()
    sugg = build_suggestions(load_orders(), food, order_lines)
    if "--claude" in argv:
        if not os.environ.get("ANTHROPIC_API_KEY"):
            print("Notice: ANTHROPIC_API_KEY is not set - using rules only.")
        else:
            try:
                apply_claude(sugg, food, order_lines=order_lines)
            except Exception as e:  # network, refusal, bad JSON: keep rules output
                print(f"Notice: Claude step failed ({type(e).__name__}: {e}) - using rules only.")
    if os.path.dirname(OUT):
        os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(sugg, f, ensure_ascii=False, indent=1)
    counts = {}
    for s in sugg:
        counts[s["kind"]] = counts.get(s["kind"], 0) + 1
    print(f"Wrote {len(sugg)} suggestions to {OUT}")
    for k in KINDS:
        if counts.get(k):
            print(f"  {k:14} {counts[k]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
