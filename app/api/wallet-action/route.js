import handler from "@/server-api/wallet-action.js";
import { runLegacyHandler } from "@/lib/nextApiAdapter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  return runLegacyHandler(handler, request);
}

export async function POST(request) {
  return runLegacyHandler(handler, request);
}

export async function OPTIONS(request) {
  return runLegacyHandler(handler, request);
}
