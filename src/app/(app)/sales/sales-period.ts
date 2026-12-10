import { monthsOfPick } from "@/lib/dates";
import { monthStart } from "@/lib/sales";
import { listSales, type SaleRow } from "@/server/sales/queries";

/** Rows shown in the table at once; the totals above always count every row loaded. */
export const SALES_TABLE_MAX = 1000;

/**
 * Sales of the picked month, or of every month of the picked year up to now ("All months", owner request
 * 10 Dec 2026), newest month first. Uses the existing one-month list for each month, so access and scope are
 * exactly as before.
 */
export async function listSalesFor(pick: string, current: string, opts: Parameters<typeof listSales>[1] = {}): Promise<SaleRow[]> {
  const lists = await Promise.all(monthsOfPick(pick, current).map((key) => listSales(monthStart(key), opts)));
  return lists.flat();
}
