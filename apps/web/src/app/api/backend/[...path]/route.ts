import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = { params: Promise<{ path: string[] }> };

const API_URL = (process.env.API_URL ?? "http://127.0.0.1:3333").replace(/\/$/, "");
const COOKIE_NAME = "plantios_session";

async function proxy(request: NextRequest, context: RouteContext) {
  const { path } = await context.params;
  const target = new URL(`${API_URL}/${path.map(encodeURIComponent).join("/")}`);
  target.search = request.nextUrl.search;

  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);

  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (token) headers.set("authorization", `Bearer ${token}`);

  const isLogin = path.join("/") === "auth/login" && request.method === "POST";
  // Preserve binary multipart payloads (photos) instead of decoding them as text.
  const body = request.method === "GET" || request.method === "HEAD"
    ? undefined
    : await request.arrayBuffer();

  const upstream = await fetch(target, {
    method: request.method,
    headers,
    body,
    cache: "no-store",
  });

  const responseText = await upstream.text();
  const responseHeaders = new Headers({ "content-type": upstream.headers.get("content-type") ?? "application/json" });

  if (isLogin && upstream.ok) {
    const payload = JSON.parse(responseText) as {
      token: string;
      expiresIn?: number;
      user: unknown;
    };
    const response = NextResponse.json({ user: payload.user }, { status: upstream.status });
    response.cookies.set(COOKIE_NAME, payload.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: payload.expiresIn ?? 3600,
    });
    return response;
  }

  return new NextResponse(responseText, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
