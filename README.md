# Partner Order Helper

**Team:** _[team name]_
**Problem:** Partner ordering (problem 3)
**Built at:** Houston Claude Code Impact Lab, December 12, 2026

## In one line

The food bank's Programs Facilitator can tell every partner pantry what changed in its order, and when the truck is really coming, before the truck arrives. Messages go out in English, Spanish or Vietnamese, and the facilitator stops retyping comment-box notes.

## Who it's for

**The Programs Facilitator**, who takes most of the 95+ partners' calls. Today, partners learn an item was removed when the truck shows up. They call to ask where the truck is because the 8:30 they picked isn't the driver's window. They call because "PROTEIN ASST FRZ" means nothing to a volunteer. And warehouse staff open orders one by one to retype notes like "Leche 6 galones, gracias". The top call reasons in the sample log (order changes, disappeared items, truck, unclear items, shorts) are things this tool answers before the phone rings.

**The partner volunteer** gets a link on their phone (no login, no app) in their own language.

## What it does

It reads the Primarius portal's own CSV exports and produces three things:
1. **A food list volunteers can read**: plain names ("Milk, gallon jugs" / "Leche, botellas de un galón" / "Sữa, chai 1 gallon"), whether it's free, the limit per agency, and whether it's almost gone.
2. **A private "My orders" page for each partner**: a status timeline, a highlighted **What changed** box (reduced, removed, short at pick, added from your note, with the reason in plain words), and **the driver's actual 2-hour window**.
3. **A staff page** (stays on the staff PC). It has a phone-line lookup by partner or order number, **draft texts in EN/ES/VI** that staff read and copy, and **comment-box review**: each free-text note turned into suggested order lines with limit and stock warnings. Staff tick the lines they approve and download `approved_lines.csv` for the warehouse.

## How to try it

Needs Python 3.10+ only (no installs).

1. `python comments.py` turns comment boxes into suggested lines (add `--claude` with `ANTHROPIC_API_KEY` set to let Claude handle notes the rules can't).
2. `python build.py` builds `site/` (public) and `staff/` (local) from `data/`.
3. `cd site && python -m http.server 8000`, then open http://localhost:8000. Use the EN / ES / VI toggle.
4. Open a partner page: copy any link from `staff/partner_links.csv` (e.g. P-035) and add it after `http://localhost:8000/`.
5. Double-click `staff/index.html` for the staff page.
6. Run the tests: `python -m unittest discover -s tests`

The daily procedure for staff, step by step with failure handling, is in **[docs/RUNBOOK.md](docs/RUNBOOK.md)**.

## What's real and what's faked

**Works today:**
- Reading the four Primarius-shaped exports and the partner list. If a column is missing, the build stops with a plain message.
- Food list, per-partner order pages, what-changed and driver window, in 3 languages.
- Comment box → suggested order lines (English and Spanish notes, swaps, removals, questions, delivery notes) with limit and stock warnings, plus approval and CSV download.
- Draft partner texts in EN/ES/VI, copied by a person.

**Faked or stubbed:**
- All data is the food bank's invented sample data (export date 2026-12-11, hard-coded as "today").
- Spanish and Vietnamese were machine-translated (DeepL), then hand-corrected. **A native speaker at MCFB should read them before partners see them.**
- Texts aren't sent by the tool. Staff paste them into their own texting tool, on purpose.
- Publishing is manual (push `site/` to GitHub Pages or any static host).
- The call log used for the "top call reasons" panel is the food bank's illustrative guess.

**Data:** `data/`, copied from the Impact Lab repo (problem 3 files and `shared_partners.csv`).

## How it works

`build.py` (Python standard library) joins orders, order lines, delivery sheets and the partner list into one JSON file per partner, named by a random token (HMAC of the partner ID with a secret). The link is unguessable, needs no login, and holds only partner business records, which the food bank allows. `comments.py` handles comment-box notes with rules first. With `--claude`, only the notes the rules can't read go to Claude (`claude-haiku-5-5`), as comment text plus the item list, with no partner IDs. Claude's answer is checked against real item codes before staff see it. Everything Claude suggests still needs a staff tick. Claude Code (with subagents) built the whole project.

## What the food bank would need to use this

- Real exports saved into `exports/` (git-ignored, never published; `data/` is only the invented sample). A daily export of the Available Food List, Orders and Order Lines from the Primarius portal, plus delivery sheets as CSV from Transportation, after the 48-hour processing run.
- **A named owner:** the Programs Facilitator (to confirm), about 30 minutes a day per the runbook.
- A free static host for `site/` only. The included `.github/workflows/pages.yml` deploys just that folder to GitHub Pages. Set `PARTNER_LINK_SECRET` (private) and `SITE_BASE_URL` on the staff PC; `build.py` warns loudly if the secret is missing.
- A native Spanish and Vietnamese reader to check the wording once.

## What we'd build next

1. A "change my order" request button on the partner page that becomes a staff-approved line in the same review queue, replacing the #1 call reason.
2. Same-day near-date offers (problem 1) pushed to the same partner page.

## Team

- _[Name]_, _[role]_
- Built with Claude Code (orchestrator + subagents for data pipeline, comment parser, frontend, QA)

See also: [SPEC.md](SPEC.md) (data contract) · [MISTAKES.md](MISTAKES.md) (what went wrong and how we prevent it).
