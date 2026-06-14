import { Anthropic } from "@anthropic-ai/sdk";

// Server-only Anthropic client. Never import this from a "use client" module —
// it reads the API key from the environment and pulls in the Node SDK.

let cached: Anthropic | null = null;

export function getAnthropic(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "ANTHROPIC_API_KEY no está configurada. Agrégala en .env.local y reinicia el servidor.",
    );
  }
  cached ??= new Anthropic(); // reads ANTHROPIC_API_KEY from the environment
  return cached;
}

/** Tag attached to every Managed Agents resource that maestro creates. */
export const APP_TAG = "maestro";

/**
 * Owner stamped on sessions until real auth lands. Hardcoded admin id for now;
 * Fase 2 (Mongo + auth) will replace this with the authenticated user's id.
 */
export const ADMIN_OWNER = "admin";
