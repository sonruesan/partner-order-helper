# Submission kit (form: https://forms.gle/TWQzDJJZhM32Wtwo8, closes 3:30 PM)

## Form answers (paste)

**Team name:** _[your name or "Solo"]_
**Team members:** _[your full name]_ (solo)
**Problem:** 3. Partner ordering
**Project link:** https://claude.ai/artifact/HWGqU3cWma2gg9ohDHGvt9 (Claude artifact, shared to the organization)
**Live link:** https://claude.ai/artifact/HWGqU3cWma2gg9ohDHGvt9

**What it does:**
The headline: orders can't be edited once sent, so every change is a phone call. Now a partner taps "Ask for a change" on their phone, and it goes out as an ordinary text with a short code line (#CR ...). The staff page decodes that text into a checked request (stock, limits, cutoff), and staff approve or decline in one click. A reply is drafted in the partner's language, and approved lines join the CSV for the warehouse. No new login, no server, and nothing writes into Primarius. A Live demo tab shows the phone and staff side by side. Partner Order Helper sits beside Primarius and reads only its CSV exports. It gives every partner pantry a private, no-login page in English, Spanish or Vietnamese. The page shows what changed in their order (reduced, removed, short, added from their note) and why, plus the driver's real 2-hour window instead of the 8:30 they picked. Partners also get a food list a volunteer can read ("Milk, gallon jugs", not "D2001 MILK 1 GAL ASST"). The Programs Facilitator gets a staff page with a phone-line lookup by partner or order and draft texts in EN/ES/VI to read and copy. Comment-box notes such as "Leche 6 galones, gracias" become suggested order lines with limit and stock warnings. Staff tick the lines and hand the warehouse one CSV instead of retyping notes. Claude Code built it with an orchestrator and subagents (data pipeline, parser, frontend, code review, fixes). At runtime, Claude (claude-haiku-5-5) reads the comment-box notes the rules can't. It gets only the note text and the item list, never partner IDs, and every Claude line is checked against real item codes and never pre-ticked.

**Who it's for:**
The Programs Facilitator who answers the partner phone line, and the volunteer pantry coordinators (many Spanish- or Vietnamese-speaking) ordering from their phones.

**What's real and what's faked:**
Real: reading the four Primarius-shaped exports and the partner list (with plain-language errors if columns change), per-partner pages, the what-changed box, driver windows, the 3-language food list, the comment-box parser (237 of 237 sample notes handled, English and Spanish), approval and CSV, and draft texts. Change requests: the sheet, the #CR text format, decoding, checks, approve/decline and reply drafts are real. In the demo the two sides share browser storage; in real use the text message carries the request. Plus 52 automated tests, a staff runbook and a mistakes log. Faked: all data is MCFB's invented sample (export date fixed at 2026-12-11). Spanish and Vietnamese are machine-translated and then hand-corrected, and still need a native-speaker review. Texts are copied and sent by staff, not by the tool (on purpose). The call-reasons panel uses MCFB's illustrative call log. Claude's path for unreadable notes is tested with a mocked API; the sample notes were all handled by rules.

**OK to share publicly:** _[your call]_

## 90-second demo script

| Time | Say | Show |
|---|---|---|
| 0:00–0:10 | "We're _[team]_, problem 3, partner ordering." | Food list in English |
| 0:10–0:30 | "95 partners order on an old portal. They find out an item was removed when the truck shows up, the 8:30 they pick isn't the driver's time, and notes like 'Leche 6 galones' get retyped by hand. It all lands on one phone line." | Staff page → top call reasons bar |
| 0:30–1:15 | "From this morning's exports, the facilitator searches P-035. Here's what changed and why, and the real truck window. One click drafts the text in Spanish. She reads it and sends it. The partner opens their link, no login, and it's all in Spanish. Switch to Vietnamese. Back on the staff side, comment-box notes become order lines with limit warnings. Tick, download, hand to the warehouse." | Search P-035 → draft ES → open partner link → toggle ES/VI → Comment review → tick → Download CSV |
| 1:15–1:30 | "Claude reads only the notes our rules can't, never partner IDs, and every suggestion needs a staff tick. Nothing writes into Primarius." | README "How it works" |
| 1:30–1:40 | "Next: a 'request a change' button so the #1 call reason becomes a ticked line, not a phone call." | Partner page |

**End on the person:** "Before, the facilitator heard about a short order when the partner called angry. Now the partner already knows, in their language."
