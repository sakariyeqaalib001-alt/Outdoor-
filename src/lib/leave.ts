import type { StatusKey } from "@/lib/brand";
import { formatDateOnly } from "@/lib/dates";
import type { MessageKey } from "@/lib/i18n";

/** Leave management (Phase 17, BRD §6.8). The database counts days and enforces every rule; this drives the screens. */
export const LEAVE_TYPES = ["annual", "sick", "maternity"] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const LEAVE_BADGE: Record<LeaveStatus, StatusKey> = { pending: "pending", approved: "approved", rejected: "rejected", cancelled: "reversed" };

/** Signed leave document: PDF, JPG or PNG, at most 5 MB (FR-LEAVE-04). */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const DOCUMENT_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

export type DocumentKind = { mime: "application/pdf" | "image/jpeg" | "image/png"; ext: "pdf" | "jpg" | "png" };

/**
 * What a file really is, from its first bytes, its name and its declared type — all three must agree.
 * Returns null for anything that is not a PDF, JPEG or PNG.
 */
export function documentKind(bytes: Uint8Array, fileName: string, declaredType: string): DocumentKind | null {
  const name = fileName.toLowerCase();
  const is = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (is([0x25, 0x50, 0x44, 0x46, 0x2d]) && name.endsWith(".pdf") && declaredType === "application/pdf") return { mime: "application/pdf", ext: "pdf" };
  if (is([0xff, 0xd8, 0xff]) && /\.(jpe?g)$/.test(name) && declaredType === "image/jpeg") return { mime: "image/jpeg", ext: "jpg" };
  if (is([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) && name.endsWith(".png") && declaredType === "image/png") return { mime: "image/png", ext: "png" };
  return null;
}

/** A file name safe to keep and show: no folders, no control characters, at most 200 characters. */
export function safeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (clean || "document").slice(0, 200);
}

/** Database error codes → messages. */
export const LEAVE_ERRORS: Record<string, MessageKey> = {
  "not allowed": "users.errors.notAllowed",
  SUPER_ADMIN_NO_LEAVE: "leave.errors.superAdmin",
  LEAVE_CROSSES_YEAR: "leave.errors.crossesYear",
  LEAVE_DATES: "leave.errors.dates",
  LEAVE_TYPE: "leave.errors.type",
  LEAVE_REASON: "leave.errors.reason",
  LEAVE_OVERLAP: "leave.errors.overlap",
  LEAVE_NO_DAYS: "leave.errors.noDays",
  LEAVE_OVER_ENTITLEMENT: "leave.errors.overEntitlement",
  LEAVE_NOT_APPROVED: "leave.errors.notApproved",
  LEAVE_STARTED: "leave.errors.started",
  LEAVE_STATUS: "leave.errors.status",
  LEAVE_INVALID: "leave.errors.invalid",
  ALREADY_DECIDED: "leave.errors.alreadyDecided",
  SELF_APPROVAL: "leave.errors.self",
  REASON_REQUIRED: "leave.errors.reasonRequired",
  ENTITLEMENT_INVALID: "leave.errors.entitlement",
  FILE_TYPE: "leave.errors.fileType",
  FILE_SIZE: "leave.errors.fileSize",
  FILE_MISSING: "leave.errors.fileMissing",
  FILE_INVALID: "leave.errors.fileType",
  LEAVE_TYPE_OFF: "leave.errors.typeOff",
  SICK_LIMIT: "leave.errors.sickLimit",
  PROOF_REQUIRED: "leave.errors.proofRequired",
  NOT_FOUND: "leave.errors.notFound",
};

export function leaveErrorKey(message: string | undefined): MessageKey {
  const key = Object.keys(LEAVE_ERRORS).find((k) => message?.includes(k));
  return key ? LEAVE_ERRORS[key] : "users.errors.genericError";
}

/** "22/10/2026" or "22/10/2026 – 25/10/2026". */
export const dateRange = (from: string, to: string) => (from === to ? formatDateOnly(from) : `${formatDateOnly(from)} – ${formatDateOnly(to)}`);
