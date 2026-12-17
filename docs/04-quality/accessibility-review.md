# Accessibility review — Phase 20, step P20-3

**Date:** 17 Dec 2026 · **Standard:** WCAG 2.1 level AA (BRD usability: "accessible labels, WCAG 2.1 AA contrast, responsive layout") · **Decision:** T-73 · Owner answers: AA (not AAA), practice agent / Team Leader sign-in for their screens, no CI check (it would need a sign-in bypass).

Nothing about how features work changed: only labels, roles, focus and a few sizes, inside the brand rules (brand colours, Signika, light theme).

## 1. How it was checked

| Check | How | Where |
|---|---|---|
| Automatic rules (axe-core 4.14, WCAG 2.0/2.1 A + AA) | axe run inside each page of the training copy | 45 screens (list below), as Super Admin and as a practice agent / Team Leader |
| Code rules | eslint-plugin-jsx-a11y "strict" over every screen file | all `src/**/*.tsx` |
| Phone | 375 px wide (small phone): sideways scrolling, tap-target sizes | 20 screens |
| Keyboard | Tab order, visible focus, skip link, sidebar | layout and sidebar (every page), New Lead, reports filters |
| Screen-reader basics | page language and titles, one main heading, landmarks, labels, errors announced (`role="alert"`) | sign-in, SMS code, change password, all app pages (shared layout) |

**Screens checked with axe:** Sales Overview, Branch Performance, Technology Sales, Sales Trends, Operations · Sales, New Sale (agent), Approvals, Customers, Free Month, Refunds, Stock · Follow-up, Overdue · Leads, New Lead, lead page, Record Follow-up, Lead Dashboard · Reports (Sales, Follow-up outcome) · Users, Roles · Settings (General, Data Retention), Products · Payroll · Audit · Leave · Surveys, Integration, a survey dashboard · Vouchers, My Vouchers, Give Voucher, New Print Batch, Verify Voucher · WhatsApp Inbox, New Campaign, New Audience, New Template · Performance, Targets, Notifications. Sign-in, SMS code and change password were checked by hand (axe cannot load while signed out).

## 2. Findings and fixes

| # | Level | Problem | Where | Fix | Status |
|---|---|---|---|---|---|
| A-1 | Serious | Chart columns had a spoken label but no role (`aria-label` on a plain `div`) | Sales Overview, Lead Dashboard (bar charts) | `role="img"` on each column (still reachable with Tab, value read out) | Fixed |
| A-2 | Serious | Figure tiles' spoken name ("Overall Sales: 3") did not contain their visible text, so voice-control users could not say what they see | Dashboards, Leads, Approvals, Operations (all linked figure tiles) | Removed the separate label: the tile's own text (title, number, note) is now its name | Fixed |
| A-3 | Critical | The hidden file field for the signed leave form had no label and was in the Tab order | Leave | Named after its button and taken out of the Tab order (the visible button opens it) | Fixed |
| A-4 | Serious | Tables wider than the screen could not be reached or scrolled with the keyboard | Every table (Surveys, Targets, reports…) | The table frame takes keyboard focus (arrow keys scroll it) with the green focus ring | Fixed |
| A-5 | Serious | The "left out" summary list was built wrongly for screen readers | WhatsApp → New Audience | Rebuilt as a heading and a proper term/value list | Fixed |
| A-6 | Serious | Large placeholder code in light grey on white (3.1 : 1, needs 4.5 : 1) | Give Voucher | Brand gray-700 `#545A60` | Fixed |
| A-7 | Serious (keyboard) | With the sidebar folded to icons, the group headings were invisible but still caught the Tab key; when unfolded their focus was hard to see on the dark sidebar | Sidebar (every page) | Hidden from the Tab order when folded; white focus ring when unfolded | Fixed |
| A-8 | Moderate (keyboard) | No way to jump past the menu: keyboard users had to Tab through every menu item on every page | Every page | **Skip to main content** link, shown on the first Tab | Fixed |
| A-9 | Minor (phone) | Small tap targets: payroll column sort buttons (16 px) and survey chart name links (20 px) | Payroll, survey dashboards | At least 24 px tall; payroll columns also tell screen readers the sort order (`aria-sort`) | Fixed |

## 3. Checked and fine

- **Phone (375 px):** no page scrolls sideways (wide tables scroll inside their own frame); main buttons such as New Sale's Save are 44 px tall; the 20 px radio circles sit inside large tappable cards.
- **Sign-in pages:** every field labelled with the right autofill hint (`username`, `current-password`, `one-time-code`, `new-password`); the SMS code opens the number keypad; errors are announced; one heading; logo described; page language English.
- **Colours:** brand colours pass AA (also tested by `tests/unit/brand.test.ts`).
- **Dialogs and menus** (shadcn / Radix): keep focus inside, close with Esc, return focus.

## 4. Accepted as they are (owner, P20-3)

| Item | Why |
|---|---|
| The cursor starts in the SMS-code box and the voucher-code box (`autoFocus`) | Single-purpose pages; saves a tap for agents in the field |
| Inline text links such as "All reports" or "How these figures are counted" are about 20 px tall | WCAG allows small targets inside text; AA in 2.1 has no size rule |
| No automatic accessibility test in CI | It would need a sign-in bypass for CI (not wanted in a security-reviewed system) — re-run by hand with the steps below |

## 5. How to re-run the check (developer)

1. Copy `node_modules/axe-core/axe.min.js` to `public/__axe.min.js` (do not commit it), run `npm run training:build` and `npm run training:start`, and sign in on http://localhost:3001.
2. On each page, run in the browser console:
   `const s=document.createElement('script');s.src='/__axe.min.js';s.onload=async()=>console.table((await axe.run(document,{runOnly:['wcag2a','wcag2aa','wcag21a','wcag21aa']})).violations.map(v=>({id:v.id,impact:v.impact,count:v.nodes.length})));document.head.appendChild(s);`
3. Delete `public/__axe.min.js` afterwards.
