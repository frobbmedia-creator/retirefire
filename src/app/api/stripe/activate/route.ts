import { type NextRequest, NextResponse } from "next/server";
import { requestUser } from "@/lib/auth";
import { fulfillCheckoutForUser } from "@/lib/stripe/fulfillment";
import { isCheckoutSessionId } from "@/lib/stripe/activation";

const BODY_LIMIT = 1024;

function redirect(url: URL) {
  const response = NextResponse.redirect(url, 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function refused(status: number) {
  return NextResponse.json({ error: "Unable to activate this purchase." }, {
    status, headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: NextRequest) {
  const values = request.nextUrl.searchParams.getAll("session_id");
  if (values.length !== 1 || !isCheckoutSessionId(values[0])) {
    return redirect(new URL("/pro?activation=failed", request.url));
  }
  const landing = new URL("/pro/success", request.url);
  landing.searchParams.set("session_id", values[0]);
  return redirect(landing);
}

async function readSessionId(request: NextRequest): Promise<{ sessionId: string } | { status: number }> {
  const contentType = request.headers.get("content-type")?.trim().toLowerCase() ?? "";
  if (!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/.test(contentType)) return { status: 415 };
  const encoding = request.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") return { status: 415 };
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > BODY_LIMIT)) {
    return { status: /^\d+$/.test(declared) ? 413 : 400 };
  }
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const buffer = new Uint8Array(BODY_LIMIT);
  let size = 0;
  try {
    if (!request.body) return { status: 400 };
    reader = request.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > BODY_LIMIT - size) {
        void reader.cancel().catch(() => undefined);
        return { status: 413 };
      }
      buffer.set(value, size);
      size += value.byteLength;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, size));
    const fields = new URLSearchParams(text);
    if ([...fields.keys()].some((key) => key !== "intent" && key !== "session_id") ||
      fields.getAll("intent").length !== 1 || fields.get("intent") !== "activate" ||
      fields.getAll("session_id").length !== 1) return { status: 400 };
    const sessionId = fields.get("session_id");
    return isCheckoutSessionId(sessionId) ? { sessionId } : { status: 400 };
  } catch {
    return { status: 400 };
  } finally {
    try {
      reader?.releaseLock();
    } catch {
      return { status: 400 };
    }
  }
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  try {
    if (!origin || origin === "null" || new URL(origin).origin !== origin ||
      origin !== new URL(request.url).origin) return refused(403);
  } catch {
    return refused(403);
  }
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return refused(403);
  const parsed = await readSessionId(request);
  if ("status" in parsed) return refused(parsed.status);
  const { sessionId } = parsed;
  const failure = new URL("/pro?activation=failed", request.url);

  try {
    const user = await requestUser(request);
    if (!user) {
      const login = new URL("/account/login", request.url);
      login.searchParams.set("returnTo", `/pro/success?session_id=${encodeURIComponent(sessionId)}`);
      return redirect(login);
    }
    const result = await fulfillCheckoutForUser(sessionId, user.id);
    if (!result.applied) return redirect(failure);
    return redirect(new URL("/pro/workspace", request.url));
  } catch {
    return redirect(failure);
  }
}
