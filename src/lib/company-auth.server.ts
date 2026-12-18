import { createServerOnlyFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { hasCompanyOtpClaims, isCompanyEmail } from "./company-auth";

/** Enforces the same policy for RPCs and raw API requests, never trusting decoded-only JWTs. */
export const verifyCompanyRequest = createServerOnlyFn(async (request: Request) => {
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) throw new Response("Company email verification required", { status: 401 });
  const token = authorization.slice(7);
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Response("Authentication unavailable", { status: 503 });
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      headers: { Authorization: authorization },
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (headers.get("Authorization") === `Bearer ${key}` && key.startsWith("sb_")) headers.delete("Authorization");
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user) throw new Response("Company email verification required", { status: 401 });
  const { data: verified, error: claimsError } = await client.auth.getClaims(token);
  if (claimsError || !hasCompanyOtpClaims(verified?.claims) || !data.user.email_confirmed_at || !isCompanyEmail(data.user.email)) {
    throw new Response("Access requires a verified company email code", { status: 403 });
  }
  return data.user;
});