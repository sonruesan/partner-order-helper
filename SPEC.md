# Partner Order Helper — build spec (single source of truth)

Problem 3 (Partner ordering), Montgomery County Food Bank Impact Lab, Sat Dec 12 2026.
Submission deadline 3:30 PM CT. Every agent reads this file and MISTAKES.md before working.

## Who it is for
- **Partner volunteer** (pantry coordinator, often on a phone, may read Spanish or Vietnamese first).
- **Programs Facilitator** (staff, takes the partner phone line, has Claude).

## Hard limits (from the food bank)
- Nothing writes into Primarius. We only read its CSV exports in `data/` and hand back files/pages/drafts.
- No new login for partners. Partner pages are unlisted links (random token), sent by staff.
- Partner phone numbers/addresses are not in data; never invent them.
- A person approves anything that goes out: messages are drafts staff copy; comment-box lines are suggestions staff tick.
- No API key in any file. Claude is optional, read from env `ANTHROPIC_API_KEY`.
- Python stdlib only (no pip installs). Plain HTML/CSS/JS (no framework, no build step, no CDN).
- "Today" for the demo = **2026-12-11** (export date). Constant `AS_OF` in build.py.

## Layout
```
data/                      exports (input, read-only)
build.py                   reads data/ -> writes site/ and staff/
comments.py                comment box -> suggested order lines (rules, optional Claude)
site/                      PUBLIC (GitHub Pages): partners see this
  index.html               readable food list (EN/ES/VI)
  order.html?k=TOKEN       "my orders": status, what changed, truck window
  assets/app.css, assets/i18n.js, assets/food.js, assets/order.js
  i18n/en.json es.json vi.json
  data/food.json
  data/p/<token>.json      one per partner
staff/                     LOCAL ONLY (never published): staff open staff/index.html from disk
  index.html               phone-line helper + comment-box review
  data.js                  window.STAFF_DATA = {...}   (script tag, works on file://)
  partner_links.csv        partner_id,link  (for staff to text)
  approved_lines.csv       produced by the browser download button
tests/                     unittest, run: python -m unittest discover -s tests
```

## Data contract (exact)

### site/data/food.json
```json
{"as_of":"2026-12-11","items":[
 {"code":"D2001","desc_raw":"MILK 1 GAL ASST","category":"Dairy","cat_key":"dairy",
  "storage":"Refrigerated","storage_key":"cold","packing":"4/1 GAL","weight_per_case_lb":36.0,
  "cases_available":204,"price_per_case":0.0,"no_cost":true,"limit":null,"low_stock":false}]}
```
- cat_key: produce, dairy, bakery, deli, protein, frozen, dry, drinks, nonfood, unsorted
  (map: Produce, Dairy, Bakery, "Deli / prepared", "Meat / protein", "Frozen prepared", "Dry grocery", Beverages, "Non-food / mixed goods", Unsorted)
- storage_key: dry | cold (Refrigerated) | frozen
- low_stock: cases_available <= 10. limit: int or null.

### site/data/p/<token>.json
token = first 16 hex chars of HMAC-SHA256(key=env PARTNER_LINK_SECRET or "demo-secret-change-me", msg=partner_id).
```json
{"partner_id":"P-035","type":"Church pantry","town":"Conroe","gets_food_by":"Delivery by MCFB truck",
 "distribution_days":["Mon","Thu"],"as_of":"2026-12-11",
 "orders":[{"order_no":"SO900143","requested_date":"2026-12-07","delivery_or_pickup":"Delivery",
   "time_chosen":"08:30","status":"Confirmed","status_key":"delivered","comment":"...",
   "lines":[{"code":"P1108","desc_raw":"ONIONS YELLOW 50#","cases_ordered":1,"cases_released":1,
             "cases_picked":1,"result_key":"ok","reason_key":null}],
   "changes":[{"code":"G7035","desc_raw":"OATS QUICK 42 OZ","result_key":"removed",
               "from":4,"to":0,"reason_key":"not_available"}],
   "window":{"date":"2026-12-07","window":"07:00-09:00","note":"Agency not ready, came back"}}]}
```
- Include orders with requested_date >= AS_OF minus 7 days, newest first.
- status_key: Entered->received, Reviewed->reviewed, Released->released, Picked->packed, Confirmed->delivered
- result_key: ok, reduced, removed, short (short at pick), added (added by warehouse from comment),
  placeholder (placeholder: qty 1...), pending (blank line_result)
- reason_key: not_enough (Not enough on hand at processing), not_available (Not available at processing),
  pick_short (Pick came up short), null
- changes = lines whose result_key in reduced/removed/short/added/placeholder.
  from = cases_ordered (null for added), to = cases_picked if present else cases_released.
- window: from p3_delivery_sheets matching order_no (stop_type Delivery); null if none. note = handwritten_note or null.

### staff/data.js
`window.STAFF_DATA = {"as_of":..., "partners":[{partner_id,type,town,gets_food_by,distribution_days,link,orders:[same as above]}],
 "comment_suggestions":[...see comments schema...], "food":{code: {desc_raw,cases_available,limit,packing}},
 "call_reasons":[["Want to change an order already sent",29],...]}`
link = `order.html?k=<token>` (relative; staff prepend the public base URL set by env SITE_BASE_URL, default "").

### Comment suggestions schema (comments.py output, staff/comment_suggestions.json)
```json
[{"order_no":"SO900143","partner_id":"P-035","comment":"Need 8 gallons of milk, 10 boxes produce",
  "kind":"add","lines":[{"item_code":"D2001","cases":2,"why":"8 gal / 4 gal per case"},
                        {"item_code":"M3000","cases":10,"why":"10 boxes"}],
  "warnings":[], "confidence":"high","source":"rules","reply_key":null}]
```
- kind: add | swap | remove | question | delivery_note | repeat_order | call_back | unknown
- For remove/swap, a line with negative cases means take off.
- warnings: e.g. "over agency limit 6", "only 3 cases available".
- Only orders with a non-empty comment. Never invent quantities silently: unknown qty -> cases 1 and confidence "low" with why "quantity not given".
- source: "rules" or "claude" (Claude used only for comments rules mark unknown, and only when ANTHROPIC_API_KEY is set; model claude-haiku-5-5; output validated against item codes in food list; any invalid -> dropped with warning).

## i18n
- Flat JSON keys, `site/i18n/en.json` is the master. es/vi must have every key (tests check).
- Item display names: key `item.<CODE>`; categories `cat.<cat_key>`; storage `storage.<storage_key>`;
  status `status.<status_key>`; results `result.<result_key>`; reasons `reason.<reason_key>`.
- Placeholders use `{name}` and must survive translation unchanged.
- Language: `?lang=es` > localStorage `lang` > navigator.language > en. Toggle buttons EN / ES / VI on every page; set `<html lang>`.
- Agents who need a NEW key: add it to en.json only and list it in your final report. The orchestrator translates.

## UX rules
- Mobile-first, works at 360px wide, large tap targets (>=44px), font >= 16px, high contrast (WCAG AA).
- Plain words, no item codes as the main label (code shown small).
- Works with no JS errors; no external network calls.
