# Payroll and incentives (Phase 16)

BRD §6.9 (FR-PAY-01…15) as changed by **D-46** (the owner's November 2026 payroll sheet); SDD §15; technical choices T-33.

## Who does what

| Step | Who | Where |
|---|---|---|
| Give every Sales Agent and Team Leader a payroll profile (pay rule, region, ZAAD number) | **Super Admin** | Payroll → **Payroll profiles** |
| Change a pay rule's salary, threshold, rate or bands from a month on | Super Admin | Payroll → **Pay rules** |
| Calculate, check, send for review | **Finance** or Super Admin | Payroll |
| Finalize (after the month has ended) | Finance or Super Admin | Payroll |
| Read the sheet, download Excel / PDF / payslips | Finance, Auditor, Super Admin | Payroll |
| Own payslip | Each agent, once the month is finalized | Payroll |

## The four pay rules (D-46)

| Rule | Salary on this payroll | Incentive |
|---|---|---|
| **Permanent** (any city) | none — paid by the company with the other permanent staff; Gross = incentive | units above 15 × $5 |
| **Temporary — Hargeisa sales** | $100 | below 15: $0; from 15: every unit × $5 |
| **Temporary — regional** (Borama, Berbera, Burco, others) | $100 | every unit × $5 from the first |
| **Temporary — FTTB team** | $200 | below 8: $0; from 8: every unit × $5 |

- **Part month:** someone who joins or leaves during the month gets salary ÷ 26 × working days from their start date (or to their end date) in the system — Fridays and public holidays (Settings → Holidays) are not counted — never more than the full salary. Example: $100 ÷ 26 × 20 = $76.92.
- **Units** are eligible sales: approved **by the last day of the month** (Settings → Payroll cutoff day = 0), not refunded, not a Confirmed issue. A sale still waiting on the 1st counts in the month it is approved.
- **Bands** (Targets & KPIs, dashboard, ranking): Hargeisa 20 / 15, regional 12 / 10, FTTB team 12 / 8 (target / baseline).
- A change to a rule or profile applies from the month chosen. Finalized months keep the values they were paid with.

## The monthly steps

1. Early in the new month, open **Payroll**, pick the month and press **Calculate**.
2. Check the orange lines and fix them: no payroll profile, no ZAAD number, on hold (open audit case), New + Retention ≠ Grand Total. Press **Recalculate** after each fix.
3. Open a line (▸) to see how it was worked out: rule, incentive sum, salary and any corrections.
4. **Send for review**, check the sheet (Excel / PDF), then **Finalize**. Finalize refuses if anything changed since the review or a line still needs attention.
5. Pay each line's Gross Pay to its ZAAD number. Agents can download their own payslip.

**Open months update themselves (D-47):** while a month is not finalized, a refund reversal, an approval or rejection, an audit hold or a Confirmed issue changes its payroll at once. If the month was under review it goes back to draft, so it is reviewed again before it is finalized.

After finalization the month never changes: its paid sales are locked, and the month's ranking is written. A refund approved later, or an audit case closed as a Confirmed issue on a paid sale, appears as an **Adjustments** amount in the next month's payroll (for example a Hargeisa agent paid for exactly 15 units who loses one sale gives back the whole $75).

## Sheet layout

Same columns and order as the November 2026 sheet: No., Name, Region, FTTA, FTTB, FTTH, LTE, Grand Total, New, Retention, Revenue, Incentive, Salary, Gross Pay, ZAAD NUMBER, and a totals row. Grouped by payroll group (OutdoorSalesHargeisa, OutdoorSalesBorama, OutdoorFTTBHargeisa, OutdoorSalesBerbera, OutdoorSalesBurco), numbered 1, 2, 3…. ZAAD numbers are stored as 063 + 7 digits and exported as text. An Adjustments column appears only in months with corrections.

## Parallel run (Roadmap gate)

Run one real month in the system next to the manual sheet and compare line by line; Finance signs off the differences. The automated tests already rebuild the November 2026 sheet exactly (every row and the totals $1,135.00 / $3,376.92 / $4,511.92).
