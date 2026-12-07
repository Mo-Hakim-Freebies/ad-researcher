import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/local-db";
import { BUCKET } from "@/lib/ad-researcher/store";

/**
 * Where the browser puts an uploaded creative: PUT /api/ad-researcher/upload?path=<the path startUploads gave it>,
 * with the file as the body. The file is kept in the local file store (./data/storage), and finishUploads then makes
 * it an ad.
 *
 * Only a path startUploads hands out is taken (a batch's own uploads folder, a fresh name, a picture or video type),
 * only for a batch of uploads that's there, never over a file already kept, and never over 60 MB.
 */
export const dynamic = "force-dynamic";

const MAX_UPLOAD = 60 * 1024 * 1024;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PATH = new RegExp(`^[a-z0-9-]{1,40}/(${UUID})/uploads/${UUID}\\.(png|jpg|webp|mp4|mov)$`);
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime" };

const no = (error: string, status: number) => NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function PUT(request: NextRequest) {
  const path = request.nextUrl.searchParams.get("path") ?? "";
  const match = PATH.exec(path);
  if (!match) return no("That isn't an upload this app asked for.", 400);
  const [, runId, ext] = match;
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== TYPES[ext]) return no("Upload a PNG, JPEG or WebP image, or an MP4 or MOV video.", 415);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_UPLOAD) return no("The file is too large: 60 MB at most.", 413);

  const db = await createClient();
  const { data: run, error: runError } = await db.from("ad_researcher_runs").select("id, source, workspace_id").eq("id", runId).maybeSingle();
  if (runError || !run || run.source !== "import" || !path.startsWith(`${run.workspace_id}/${run.id}/`)) return no("That batch isn't there any more.", 404);

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (!bytes.length) return no("The file is empty.", 400);
  if (bytes.length > MAX_UPLOAD) return no("The file is too large: 60 MB at most.", 413);
  const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false });
  if (error) return no(error.message, 409);
  return NextResponse.json({ ok: true, path }, { status: 201, headers: { "Cache-Control": "no-store" } });
}
