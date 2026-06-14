import type { NextRequest } from "next/server";
import { createAgent, listAgents } from "@/lib/managed-agents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : "Error desconocido";
}

export async function GET() {
  try {
    const agents = await listAgents();
    return Response.json({ agents });
  } catch (e) {
    return Response.json({ error: errorMessage(e) }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body: unknown = await request.json();
    const data = (body ?? {}) as {
      name?: unknown;
      model?: unknown;
      system?: unknown;
      enableTools?: unknown;
    };

    const name = typeof data.name === "string" ? data.name.trim() : "";
    if (!name) {
      return Response.json(
        { error: "El nombre del agente es obligatorio." },
        { status: 400 },
      );
    }

    const agent = await createAgent({
      name,
      model:
        typeof data.model === "string" && data.model
          ? data.model
          : "claude-opus-4-8",
      system: typeof data.system === "string" ? data.system : undefined,
      enableTools: data.enableTools !== false,
    });

    return Response.json({ agent }, { status: 201 });
  } catch (e) {
    return Response.json({ error: errorMessage(e) }, { status: 500 });
  }
}
