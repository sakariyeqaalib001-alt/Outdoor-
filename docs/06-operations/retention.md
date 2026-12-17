# Data retention (Phase 20 P20-2, D-28, T-72)

How long each kind of data is kept, and what happens after. You can see this, the oldest record and how many records are due on **Settings → Data Retention** (Super Admin).

| Kind of data | Kept for | After that |
|---|---|---|
| Sales and customers (sales, customers, approvals, switches, refunds, leads, vouchers) | 7 years | Super Admin review (below) |
| Stock | 7 years | Super Admin review |
| Payroll and targets (payroll, payslips, adjustments, targets, rankings) | 7 years | Super Admin review |
| Audit and history (audit cases and rule hits, change history, activity and download logs) | 7 years | Super Admin review |
| Leave (requests, medical certificates, signed forms) | 7 years after the person leaves | Super Admin review |
| Sign-in records (SMS codes, verified sessions, lockouts) | 90 days | Removed automatically |
| Notifications (in-app messages, alert email queue) | 1 year | Removed automatically |
| WhatsApp words (message text, campaign details, inbox preview) | 2 years | Words cleared automatically; who, when and status kept |
| WhatsApp consent and opt-outs | For ever | Never removed |
| Survey submissions | As KoboToolbox keeps them | Mirrors KoboToolbox |

## The automatic clean-up

- Runs **once a day**, the first time anyone opens a page (through the notification bell, like lead reminders). No timer and no secret key.
- Removes only the "removed automatically" / "cleared" rows above. Each run is listed on the page and in the activity log, with **counts only**.
- Someone signed in for more than 90 days is asked for a new SMS code once (their verified session was removed).
- The change history never keeps WhatsApp words: they are stored there as `***`, so clearing them removes them for good.

## The 7-year review (from October 2033)

The system started in October 2026, so nothing reaches 7 years before **October 2033**. Business records are **never removed automatically**. When "Due now" shows a number on Settings → Data Retention:

1. The Super Admin decides with management whether to remove the due records (a legal hold or an open dispute means: keep them).
2. Download an archive first: the reports for the period (Sales, Refunds, Stock, Audit, Leave) as Excel, and the payroll sheets of those months. Store the files in the company's archive.
3. Removal itself will be a reviewed database change prepared for that date (linked records — sales, stock, payroll, history — must be removed together and in order). Ask the developer then; it is not a button today, because the tables may have changed by 2033.
4. Leave documents of people who left more than 7 years ago are removed from file storage in the same change.
