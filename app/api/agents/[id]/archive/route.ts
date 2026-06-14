import type { NextRequest } from "next/server";
import { archiveAgent } from "@/lib/managed-agents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Archive is permanent (no delete exists for agents). Existing sessions survive.
export async function POST(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    await archiveAgent(id);
    return Response.json({ ok: true });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Error al archivar el agente" },
      { status: 500 },
    );
  }
}
