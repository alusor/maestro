import type { NextRequest } from "next/server";
import { listSessions } from "@/lib/managed-agents";
import { isActiveSession } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const status = request.nextUrl.searchParams.get("status");
    let sessions = await listSessions();
    if (status === "active") {
      sessions = sessions.filter(isActiveSession);
    } else if (status) {
      sessions = sessions.filter((s) => s.status === status);
    }
    return Response.json({ sessions });
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : "Error desconocido" },
      { status: 500 },
    );
  }
}
