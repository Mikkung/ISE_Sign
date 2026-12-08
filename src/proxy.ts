import { NextResponse, type NextRequest } from "next/server";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { allowsAuthMethod, studentSessionCookie } from "@/lib/auth-method";
import { isPublicPath, requiredRouteRoles } from "@/lib/route-access";
import { isConfirmedStudentUser } from "@/lib/student-registration";
import type { UserRole } from "@/lib/types";

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  // Supabase can fall back to the configured Site URL instead of the callback URL.
  if (request.method === "GET" && (pathname === "/" || pathname === "/login") && request.nextUrl.searchParams.has("code")) {
    const callback = request.nextUrl.clone();
    callback.pathname = "/auth/callback";
    return NextResponse.redirect(callback);
  }
  let response = NextResponse.next({ request });

  function withSessionCookies(target: NextResponse) {
    for (const cookie of response.cookies.getAll()) target.cookies.set(cookie);
    return target;
  }

  function redirectTo(path: string, login = false) {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    if (login) url.searchParams.set("next", pathname + request.nextUrl.search);
    return withSessionCookies(NextResponse.redirect(url));
  }

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return isPublicPath(pathname) ? response : NextResponse.json({ error: "Authentication is unavailable." }, { status: 503 });
  }
  // This page must remain reachable even for inactive or missing profiles.
  if (pathname === "/unauthorized") return response;

  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookies: Array<{ name: string; value: string; options: CookieOptions }>) {
        for (const { name, value } of cookies) request.cookies.set(name, value);
        const previousCookies = response.cookies.getAll();
        response = NextResponse.next({ request });
        for (const cookie of previousCookies) response.cookies.set(cookie);
        for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
      }
    }
  });
  if (isPublicPath(pathname) && pathname !== "/login") return response;
  const { data: { session } } = await supabase.auth.getSession();
  const { data: { user }, error } = await supabase.auth.getUser(session?.access_token);
  if (error || !user) {
    if (isPublicPath(pathname)) return response;
    return pathname.startsWith("/api/")
      ? withSessionCookies(NextResponse.json({ error: "Authentication is required." }, { status: 401 }))
      : redirectTo("/login", true);
  }
  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("role, is_active").eq("id", user.id).maybeSingle();
  const role = profile?.role as UserRole | undefined;
  if (profileError || !profile || !role || profile.is_active === false || !["student", "staff", "approver", "admin"].includes(role)) {
    return redirectTo("/unauthorized");
  }
  const allowedMethod = session && allowsAuthMethod(role, session.access_token, user.id, request.cookies.get(studentSessionCookie)?.value);
  const unconfirmedStudent = role === "student" && !isConfirmedStudentUser({
    email: user.email, emailConfirmedAt: user.email_confirmed_at, profile: { role, isActive: profile.is_active }
  });
  if (!allowedMethod || unconfirmedStudent) {
    // An auth-method mismatch can be a live password recovery session. A prefetched
    // app URL must not revoke that session while the password form is being used.
    if (unconfirmedStudent) await supabase.auth.signOut({ scope: "local" });
    if (pathname === "/login") return response;
    return pathname.startsWith("/api/")
      ? withSessionCookies(NextResponse.json({ error: "Sign in with the permitted method for your account." }, { status: 401 }))
      : redirectTo("/login", true);
  }
  // Login owns authenticated redirects; project pages own project-level authorization.
  const roles = requiredRouteRoles(pathname);
  if (roles && !roles.includes(role)) return redirectTo("/unauthorized");
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"]
};
