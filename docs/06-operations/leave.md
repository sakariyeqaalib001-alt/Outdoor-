# Leave management (Phase 17)

How leave works in the system (BRD §6.8, D-18; technical notes in T-34).

## Who does what

| Who | What |
|---|---|
| Every staff member except Super Admin | Opens **Leave**, sees their annual balance and requests leave. Sees only their own requests and their own signed form. |
| Super Admin | Approves or rejects requests, cancels approved leave that has not started, attaches the signed leave form, sets annual leave days, opens the **Leave** report. |
| Anyone else | Cannot see other people's leave, in the app or in the file storage. |

## Requesting leave

1. **Leave → Request leave**.
2. Choose **Annual**, **Sick** or **Maternity**, the first and last day, and a reason.
3. The leave days are counted at once: the weekend days from Settings (Friday) and public holidays (Settings → Holidays) are not counted.
4. **Sick leave** (D-48): at most **15 working days a year** (waiting and approved count). Above that the request cannot be sent or approved. Sick leave of **more than 3 working days** needs a **medical certificate**: the person hands it in, and the **Super Admin attaches it** (Leave → Requests → Attach medical certificate; PDF, JPG or PNG, up to 5 MB) — the leave cannot be approved before that (D-49). Only the person and Super Admin can open it. The numbers are in Settings → Leave.
   **Sick** and **Maternity** leave can each be switched off in Settings → Leave; then they are not offered and cannot be requested (requests already made stay). Annual leave is always on.
5. Annual leave above the days left can still be sent; the request is marked and the Super Admin must write an override reason to approve it.

Refused: last day before the first day, leave running past 31 December (make two requests), dates more than a year away, dates with no working day, and dates that overlap a request already waiting or approved.

## Deciding

**Leave → Requests** lists the waiting requests with the person's annual balance.

- **Approve**: optional note; an override reason is required when the annual days are above the balance.
- **Reject**: a reason is required. The person is notified either way.
- **Cancel leave**: only for approved leave that has not started; a reason is required.

Requests are never edited or deleted; every change is kept in the history.

## The signed leave form

After approval, print the form, sign it and scan or photograph it.

1. **Leave → Requests**, find the approved request, **Attach signed form**.
2. PDF, JPG or PNG, at most 5 MB. The file's content must match its type.
3. A new upload replaces the form shown; earlier files are kept.

Files are stored in a private bucket (`leave-attachments`). There is no public link: **Open signed form** checks who is asking, records it, and opens a link that works for 5 minutes. The person can open their own form; nobody else except Super Admin can.

## Annual leave days

**Leave → Entitlements**: set each person's annual leave days per year. Sick leave has its own yearly limit (Settings → Leave); maternity leave is not limited.

## Payroll

Leave never changes payroll (FR-LEAVE-08): approved leave does not reduce the salary.

## Report

**Reports → Leave** (Super Admin): requests whose dates fall in the period, with type, leave days, the person's **annual days left** and **sick days left** for that year (as of today, D-50), status, decision and whether the medical certificate and signed form are attached; approved leave days by type; Excel, CSV and PDF.
