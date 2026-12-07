import { describe, expect, it } from "vitest";
import { dateRange, documentKind, leaveErrorKey, safeFileName } from "@/lib/leave";

/** Phase 17 — leave helpers (FR-LEAVE-04; UAT-25). */
const bytes = (...b: number[]) => new Uint8Array([...b, 0, 0, 0, 0, 0, 0, 0, 0]);
const PDF = bytes(0x25, 0x50, 0x44, 0x46, 0x2d);
const JPG = bytes(0xff, 0xd8, 0xff, 0xe0);
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

describe("signed leave document", () => {
  it("accepts PDF, JPG and PNG only when content, name and type agree", () => {
    expect(documentKind(PDF, "Form.PDF", "application/pdf")).toEqual({ mime: "application/pdf", ext: "pdf" });
    expect(documentKind(JPG, "scan.jpeg", "image/jpeg")).toEqual({ mime: "image/jpeg", ext: "jpg" });
    expect(documentKind(PNG, "scan.png", "image/png")).toEqual({ mime: "image/png", ext: "png" });
  });

  it("refuses renamed or other files", () => {
    expect(documentKind(PNG, "scan.pdf", "application/pdf")).toBeNull(); // PNG content named .pdf
    expect(documentKind(PDF, "form.pdf", "image/png")).toBeNull(); // wrong declared type
    expect(documentKind(bytes(0x4d, 0x5a), "tool.exe", "application/pdf")).toBeNull();
    expect(documentKind(bytes(0x3c, 0x68, 0x74, 0x6d, 0x6c), "page.html", "text/html")).toBeNull();
    expect(documentKind(new Uint8Array(), "empty.pdf", "application/pdf")).toBeNull();
  });

  it("keeps only a plain file name", () => {
    expect(safeFileName(String.raw`C:\Users\me\Leave form.pdf`)).toBe("Leave form.pdf");
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("a\u0000b\u001f.pdf")).toBe("ab.pdf");
    expect(safeFileName("")).toBe("document");
    expect(safeFileName(`${"x".repeat(300)}.pdf`).length).toBe(200);
  });
});

describe("display helpers", () => {
  it("date range and error messages", () => {
    expect(dateRange("2026-12-05", "2026-12-05")).toBe("05/12/2026");
    expect(dateRange("2026-12-05", "2026-12-10")).toBe("05/12/2026 – 10/12/2026");
    expect(leaveErrorKey("LEAVE_OVERLAP")).toBe("leave.errors.overlap");
    expect(leaveErrorKey("permission denied")).toBe("users.errors.genericError");
  });
});
