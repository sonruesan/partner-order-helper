## Runbook: Partner Order Helper, daily partner update
**Owner:** Programs Facilitator (named owner still to be confirmed by MCFB) | **Frequency:** Daily, Mon–Fri, after the warehouse processes orders (48 hours before delivery)
**Last updated:** 2026-12-12 | **Last run:** 2026-12-12 (demo, on sample exports dated 2026-12-11)

### Purpose
Partners shouldn't find out about changes to their order when the truck arrives. This runbook turns the Primarius portal exports into:
1. a **food list partners can read** in English, Spanish or Vietnamese (no login),
2. a **"My orders" page for each partner** showing what changed and the driver's real arrival window,
3. **draft text messages** you read, then send yourself,
4. **suggested order lines from the comment box** that you tick, so the warehouse stops retyping notes.

Nothing is written into Primarius. Nothing is sent without a person reading it first.

### Prerequisites
- [ ] A PC with Python 3.10 or newer (`python --version`). No other installs needed.
- [ ] The `partner-order-helper` folder (from GitHub) on that PC.
- [ ] Permission to run these Primarius portal exports as CSV: Available Food List, Orders, Order Lines. You also need the delivery sheets as CSV (Transportation).
- [ ] The partner list (`shared_partners.csv`). Update it only when partners change.
- [ ] Optional: an `ANTHROPIC_API_KEY` set as an environment variable on this PC. **Never put the key in a file.** Without it, everything still works using built-in rules.
- [ ] `PARTNER_LINK_SECRET` set once as an environment variable on this PC and kept the same afterwards. Changing it changes every partner's link.
- [ ] The public site address (for example a GitHub Pages URL) set as `SITE_BASE_URL`.

### Procedure

#### Step 1: Export from Primarius (5 min)
```
Portal admin → export as CSV, save into partner-order-helper\exports\ (create the folder once) with these exact names:
  p3_available_food_list.csv   (Available Food List)
  p3_orders.csv                (Orders)
  p3_order_lines.csv           (Order lines)
  p3_delivery_sheets.csv       (from Transportation's delivery sheets)
  shared_partners.csv          (partner list - copy once, update when partners change)
Overwrite yesterday's files. The exports\ folder is never uploaded anywhere (it is git-ignored).
(The data\ folder holds only the food bank's invented sample data, used when exports\ doesn't exist.)
```
**Expected result:** four files with today's date in Windows "Date modified".
**If it fails:** if an export's columns changed, don't rename them by hand. Stop and escalate (see Escalation). The tool checks column names and will tell you which one is missing.

#### Step 2: Read the comment boxes (1 min)
```
Open a terminal in the partner-order-helper folder and run:
  python comments.py
(or, with the Claude key set:  python comments.py --claude)
```
**Expected result:** it prints how many comments it read and a count by kind (add, swap, remove, question, delivery note, unknown). It writes `staff\comment_suggestions.json`.
**If it fails:** run it again without `--claude`. The rules work offline.

#### Step 3: Build the pages (1 min)
```
  python build.py
```
**Expected result:** "Reading exports from: exports/" then a summary such as "55 food items, 95 partner pages, N orders with changes". "Today" is set to today's date automatically (override with `--as-of 2026-12-14`).
**A WARNING about PARTNER_LINK_SECRET means the secret isn't set: stop and set it before Step 4.** It updates `site\` (public pages) and `staff\` (your page, which stays on this PC).
**If it fails:** read the last line of the error. It usually names a missing file or column (go back to Step 1).

#### Step 4: Publish the public pages (2 min)
```
Commit and push the site\ folder. The included GitHub workflow (.github/workflows/pages.yml)
publishes ONLY site\ to GitHub Pages. NEVER upload staff\ or exports\: they list every partner,
every partner's link and the raw orders.
```
**Expected result:** the food list opens at `SITE_BASE_URL/index.html` on your phone.
**If it fails:** partners can still be told by text (Step 6). The pages are a convenience, not the only channel.

#### Step 5: Review comment-box suggestions (10–15 min)
```
Open staff\index.html (double-click; it works without internet).
Go to "Comment-box review".
For each comment: read the original note, check the suggested item and cases,
tick the lines you approve. Low-confidence lines start unticked.
Watch for warnings: "over agency limit", "only N cases available".
Click "Download approved lines (CSV)" → save as staff\approved_lines.csv.
```
**Expected result:** a CSV with order number, partner, item code, description and cases for each approved line.
**If it fails / unsure:** leave the line unticked and call the partner. Questions such as "how big is the MIXED GOODS pallet?" show a suggested answer for you to text back.

#### Step 6: Hand approved lines to the warehouse (2 min)
```
Email or print approved_lines.csv for the warehouse lead who keys orders into Primarius.
```
**Expected result:** the warehouse keys lines from one sorted list instead of opening each order to read its comment.
**If it fails:** the warehouse can keep opening orders as they do today. Nothing is lost.

#### Step 7: Text partners whose orders changed (10 min)
```
In staff\index.html, filter "Orders with changes".
For each partner: pick their language (EN / ES / VI), read the draft, edit if needed,
click Copy, paste into your usual texting tool (e.g. Google Voice) and send.
The draft includes the partner's private "My orders" link.
```
**Expected result:** every partner with a reduced, removed or short item hears about it before the truck. Their driver window is in the same message.
**If it fails:** call them. The staff page shows everything you'd need to say.

#### Step 8: Answer the phone line faster (all day)
```
When a partner calls: type their partner ID or order number in the staff page search.
You see their orders, what changed and why, and the driver's window.
```
**Expected result:** "Where's my truck?", "my item disappeared" and "what is this item?" can be answered in seconds, without walking to the warehouse.

### Verification
- [ ] Open the food list on a phone and switch EN → ES → VI. Every label changes language.
- [ ] Open one partner's "My orders" link. The latest order's changes match the order lines export.
- [ ] `approved_lines.csv` has only lines you ticked.
- [ ] Every partner with a change got a message (tick them off in the staff page).

### Troubleshooting
| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| Partner says "this link doesn't work" | `PARTNER_LINK_SECRET` changed, or site not published | Use the same secret as before; republish `site\`; resend the link from the staff page |
| A partner page shows old orders | Build ran on yesterday's exports | Redo Steps 1–4 |
| Food list shows a code (e.g. "D2099") instead of a plain name | New item not yet named | Add `item.D2099` to `site\i18n\en.json`, `es.json`, `vi.json` (ask your tech contact) |
| A Spanish or Vietnamese word looks wrong | Machine translation | Fix the word in `site\i18n\es.json` / `vi.json`, rebuild, and note it in `MISTAKES.md` |
| Comment suggestion picked the wrong item | Unusual wording | Untick it; key it by hand; note the comment in `MISTAKES.md` so the rule gets added |
| `python` not found | Python not installed / not on PATH | Install Python 3 from python.org (tick "Add to PATH") |

### Rollback
Every step is read-only for Primarius. To undo a bad day: put yesterday's CSVs back in `exports\`, rerun Steps 2–4, and tell the warehouse to ignore today's `approved_lines.csv`. If the site itself is wrong, take it down or republish the previous version. Partners fall back to phone and text, as they do today.

### Escalation
| Situation | Contact | Method |
|-----------|---------|--------|
| Export columns changed / build errors you can't read | Tech owner (to be named by MCFB; Impact Lab team until handover) | Email with the error text |
| An order change the partner disputes | Operations and Inventory manager | Phone |
| Driver window wrong or truck late | Transportation Supervisor | Phone / radio |
| Anything that looks like a neighbor's personal data in an export | Programs Manager | Stop. Don't build or publish. Report it |

### History
| Date | Run by | Notes |
|------|--------|-------|
| 2026-12-12 | Impact Lab team | First run on sample exports dated 2026-12-11 |
