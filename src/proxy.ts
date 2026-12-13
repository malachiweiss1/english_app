import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = ["/login", "/auth", "/offline"];

/** Optional server-side allowlist (comma-separated) — defence in depth for a single-user app. */
function isAllowedEmail(email: string | undefined): boolean {
  const list = process.env.ALLOWED_EMAILS?.split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!list?.length) return true;
  return Boolean(email && list.includes(email.toLowerCase()));
}

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
      },
    },
  });

  // Refreshes the session cookie when needed and verifies the JWT.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(`${p}/`));
  const isApi = path.startsWith("/api/");

  if (claims && !isAllowedEmail(claims.email as string | undefined)) {
    await supabase.auth.signOut();
    if (isApi) return NextResponse.json({ error: { code: "forbidden", message: "Account not allowed." } }, { status: 403 });
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/login";
    redirect.search = "?error=not_allowed";
    return NextResponse.redirect(redirect);
  }

  if (!claims && !isPublic) {
    if (isApi) return NextResponse.json({ error: { code: "unauthorized", message: "Sign in required." } }, { status: 401 });
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/login";
    redirect.search = path === "/" ? "" : `?next=${encodeURIComponent(path + request.nextUrl.search)}`;
    return NextResponse.redirect(redirect);
  }

  if (claims && path === "/login") {
    const redirect = request.nextUrl.clone();
    redirect.pathname = "/";
    redirect.search = "";
    return NextResponse.redirect(redirect);
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets, the service worker, manifest and icons.
    "/((?!_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|icons/|pdfjs/|offline|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|mjs)$).*)",
  ],
};
