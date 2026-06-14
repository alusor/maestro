import type { NextRequest } from "next/server";
import { sendUserMessage } from "@/lib/managed-agents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Send a follow-up message to an existing session. The UI reconnects its SSE
// stream after a 200 to follow the new turn; the server-side driver progresses
// the session and answers any payment tool calls regardless of the viewer.
export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    const body = (await request.json().catch(() => ({}))) as { text?: unknown };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      return Response.json({ error: "El mensaje está vacío." }, { status: 400 });
    }
    await sendUserMessage(id, text);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Error al enviar el mensaje." },
      { status: 500 },
    );
  }
}
