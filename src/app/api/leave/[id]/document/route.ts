import { randomUUID } from "node:crypto";
import { documentKind, leaveErrorKey, MAX_DOCUMENT_BYTES, safeFileName } from "@/lib/leave";
import { t } from "@/lib/i18n";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * The signed leave document (Phase 17, FR-LEAVE-04; UAT-25). Everything runs AS the signed-in user:
 * - POST (Super Admin): the signed form for approved leave, or with ?kind=proof the medical certificate for sick leave
 *   that is waiting or approved (D-49). The file is checked (PDF / JPG / PNG by its first bytes, name and type; ≤ 5 MB),
 *   stored in the private bucket at leave/{request}/{uuid}.{ext} (Storage policy: leave.review + approved request), then
 *   recorded by public.attach_leave_document, which checks it all again.
 * - GET (the person or Super Admin; ?kind=proof for the medical certificate, D-48): public.leave_document checks access and logs it; the browser is sent to a signed
 *   link that works for 5 minutes. The bucket is private, so no permanent or public link exists.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "leave-attachments";
const LINK_SECONDS = 300;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const proof = new URL(request.url).searchParams.get("kind") === "proof";
  if (!UUID.test(id)) return Response.json({ error: t("leave.errors.notFound") }, { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: t("auth.notConfigured") }, { status: 503 });

  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_DOCUMENT_BYTES + 64 * 1024) return Response.json({ error: t("leave.errors.fileSize") }, { status: 413 });
  let file: File | null = null;
  try {
    const form = await request.formData();
    const value = form.get("file");
    file = value instanceof File ? value : null;
  } catch {
    file = null;
  }
  if (!file || file.size === 0) return Response.json({ error: t("leave.errors.fileMissing") }, { status: 400 });
  if (file.size > MAX_DOCUMENT_BYTES) return Response.json({ error: t("leave.errors.fileSize") }, { status: 413 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = documentKind(bytes, file.name, file.type);
  if (!kind) return Response.json({ error: t("leave.errors.fileType") }, { status: 415 });

  const path = `leave/${id}/${randomUUID()}.${kind.ext}`;
  const upload = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (upload.error) return Response.json({ error: t("leave.errors.uploadDenied") }, { status: 403 });

  const { error } = await supabase.rpc(proof ? "attach_medical_certificate" : "attach_leave_document", {
    p_request: id, p_path: path, p_file_name: safeFileName(file.name), p_mime: kind.mime, p_size: bytes.length,
  });
  if (error) return Response.json({ error: t(leaveErrorKey(error.message)) }, { status: 400 });
  return Response.json({ ok: true });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const kind = new URL(request.url).searchParams.get("kind") === "proof" ? "medical_proof" : "signed_form";
  if (!UUID.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return Response.json({ error: "not_configured" }, { status: 503 });

  const { data, error } = await supabase.rpc("leave_document", { p_request: id, p_kind: kind });
  const doc = ((data ?? []) as { object_path: string; file_name: string }[])[0];
  if (error || !doc) return Response.json({ error: "forbidden" }, { status: 403 });

  const signed = await supabase.storage.from(BUCKET).createSignedUrl(doc.object_path, LINK_SECONDS, { download: doc.file_name });
  if (signed.error || !signed.data?.signedUrl) return Response.json({ error: "forbidden" }, { status: 403 });
  return new Response(null, { status: 303, headers: { Location: signed.data.signedUrl, "Cache-Control": "no-store" } });
}
