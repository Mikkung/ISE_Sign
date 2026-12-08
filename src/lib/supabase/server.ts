import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { CookieOptions } from "@supabase/ssr";
import { allowsAuthMethod, studentSessionCookie } from "../auth-method";

export function hasSupabaseConfig(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export async function createSupabaseServerClient({ requireAuthMethod = false } = {}) {
  if (!hasSupabaseConfig()) {
    return null;
  }

  const cookieStore = await cookies();

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: CookieOptions }>) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Server Components cannot set cookies. Middleware or Route Handlers can.
          }
        }
      }
    }
  );

  if (requireAuthMethod) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (!session || sessionError) return null;
    const { data: { user }, error } = await supabase.auth.getUser(session.access_token);
    if (!user || error) return null;
    const { data: profile, error: profileError } = await supabase.from("profiles")
      .select("role, is_active").eq("id", user.id).maybeSingle();
    if (profileError || !profile || profile.is_active === false ||
        !allowsAuthMethod(profile.role, session.access_token, user.id, cookieStore.get(studentSessionCookie)?.value)) return null;
  }
  return supabase;
}
