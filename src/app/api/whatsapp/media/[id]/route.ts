import { createSupabaseServerClient } from "@/lib/supabase/server";
import { fetchMedia } from "@/server/whatsapp/meta";

/**
 * A customer's photo / voice note / document from an Inbox conversation (W6, answer 4): fetched from Meta when opened,
 * never stored. Only for people who may see the conversation (public.whatsapp_inbox_media checks it as the signed-in user).
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("not found", { status: 404 });
  const supabase = await createSupabaseServerClient();
  if (!supabase) return new Response("not configured", { status: 503 });
  const { data } = await supabase.rpc("whatsapp_inbox_media", { p_message: id });
  const media = data as { media_id: string; mime: string | null; name: string | null } | null;
  if (!media?.media_id) return new Response("not found", { status: 404 });
  const file = await fetchMedia(media.media_id);
  if (!file.ok) return new Response("unavailable", { status: 502 });
  const safeName = (media.name ?? "file").replace(/[^\w.\- ]+/g, "_").slice(0, 100);
  const inline = /^(image|audio|video)\//.test(file.mime) || file.mime === "application/pdf";
  return new Response(file.body, {
    headers: {
      "content-type": file.mime,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${safeName}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
