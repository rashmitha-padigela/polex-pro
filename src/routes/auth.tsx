import { createFileRoute, useNavigate, redirect } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Mail, ShieldCheck, RefreshCw, LockKeyhole, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getCompanyUser } from "@/lib/company-session";
import { isCompanyEmail, normalizeCompanyEmail, isSixDigitOtp, OTP_EXPIRY_SECONDS, resendRemaining } from "@/lib/company-auth";
import { PoleXLogo } from "@/components/brand/PoleXLogo";

export const Route = createFileRoute("/auth")({
  ssr: false,
  beforeLoad: async () => {
    if (await getCompanyUser()) throw redirect({ to: "/dashboard" });
  },
  head: () => ({ meta: [
    { title: "Company Sign-in — POLE X PRO" },
    { name: "description", content: "Secure company-email access to the POLE X PRO utility engineering platform." },
    { property: "og:title", content: "Company Sign-in — POLE X PRO" },
    { property: "og:description", content: "Secure company-email access to utility engineering projects." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [sentEmail, setSentEmail] = useState("");
  const [token, setToken] = useState("");
  const [lastSentAt, setLastSentAt] = useState(0);
  const [now, setNow] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const remaining = lastSentAt ? resendRemaining(lastSentAt, now) : 0;
  const expires = lastSentAt ? Math.max(0, OTP_EXPIRY_SECONDS - Math.floor((now - lastSentAt) / 1000)) : 0;

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    // Persist the resend deadline across reloads, never the OTP or session.
    const saved = sessionStorage.getItem("company-otp-request");
    if (saved) {
      try {
        const pending = JSON.parse(saved);
        if (isCompanyEmail(pending.email) && typeof pending.time === "number" && Date.now() - pending.time < OTP_EXPIRY_SECONDS * 1000) {
          setEmail(pending.email); setSentEmail(pending.email); setLastSentAt(pending.time);
        }
      } catch { sessionStorage.removeItem("company-otp-request"); }
    }
    return () => clearInterval(timer);
  }, []);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    setError(""); setNotice("");
    const address = normalizeCompanyEmail(sentEmail || email);
    if (!isCompanyEmail(address)) { setError("Use your @spatialalphabet.com or @spatialalphabet.net company email address."); return; }
    if (lastSentAt && resendRemaining(lastSentAt, Date.now()) > 0) return;
    setLoading(true);
    try {
      // Remove legacy sessions before starting the only permitted login flow.
      await supabase.auth.signOut({ scope: "local" });
      const { error: sendError } = await supabase.auth.signInWithOtp({
        email: address,
        options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/auth` },
      });
      if (sendError) throw sendError;
      const time = Date.now();
      setSentEmail(address); setEmail(address); setToken(""); setLastSentAt(time); setNow(time);
      sessionStorage.setItem("company-otp-request", JSON.stringify({ email: address, time }));
      setNotice("Check your company inbox for your verification code.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to send a code. Please try again.");
    } finally { setLoading(false); }
  }

  async function verifyCode(e: React.FormEvent) {
    e.preventDefault(); setError(""); setNotice("");
    if (!isCompanyEmail(sentEmail) || !isSixDigitOtp(token)) { setError("Enter the six-digit code from your company email."); return; }
    if (expires === 0) { setError("This code has expired. Request a new code."); return; }
    setLoading(true);
    try {
      const { error: verifyError } = await supabase.auth.verifyOtp({ email: sentEmail, token, type: "email" });
      if (verifyError) throw verifyError;
      const user = await getCompanyUser();
      if (!user) {
        await supabase.auth.signOut({ scope: "local" });
        throw new Error("Company email code verification is required.");
      }
      sessionStorage.removeItem("company-otp-request");
      await navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid or expired code. Please try again.");
    } finally { setLoading(false); }
  }

  return (
    <div className="grid min-h-screen bg-background lg:grid-cols-[1.08fr_0.92fr]">
      <section className="engineering-grid-inverse relative hidden overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:flex">
        <div className="pointer-events-none absolute -right-32 -top-32 h-96 w-96 rounded-full border border-sidebar-border" />
        <div className="pointer-events-none absolute -right-20 -top-20 h-72 w-72 rounded-full border border-sidebar-border" />
        <div className="relative z-10 flex w-full flex-col justify-between p-10 xl:p-14">
          <PoleXLogo inverse size="lg" />
          <div className="max-w-xl py-12">
            <div className="mb-5 inline-flex items-center gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/45 px-3 py-2 font-mono text-[9px] uppercase tracking-[0.15em] text-sidebar-foreground/60">
              <span className="h-1.5 w-1.5 bg-sidebar-primary" />
              Precision utility engineering
            </div>
            <h1 className="font-display text-[42px] font-semibold leading-[1.12] tracking-[-0.045em] xl:text-[50px]">
              From field data to<br />structure intelligence.
            </h1>
            <p className="mt-5 max-w-lg text-[15px] leading-7 text-sidebar-foreground/60">
              Design, analyze, and document utility networks in a connected engineering environment built for technical work.
            </p>
            <div className="mt-9 space-y-3">
              {["3D structure and network modelling", "GIS, survey, and LiDAR workflows", "Engineering analysis, reports, and exports"].map((item) => (
                <div key={item} className="flex items-center gap-3 text-sm text-sidebar-foreground/75">
                  <CheckCircle2 className="h-4 w-4 text-sidebar-primary" />{item}
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-[9px] uppercase tracking-[0.12em] text-sidebar-foreground/40">
            <span className="flex items-center gap-2"><i className="h-1.5 w-1.5 rounded-full bg-division-distribution" />Distribution</span>
            <span className="flex items-center gap-2"><i className="h-1.5 w-1.5 rounded-full bg-division-transmission" />Transmission</span>
            <span className="flex items-center gap-2"><i className="h-1.5 w-1.5 rounded-full bg-division-communication" />Communication</span>
            <span className="ml-auto">© {new Date().getFullYear()} Spatial Alphabet</span>
          </div>
        </div>
      </section>

      <section className="engineering-grid flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-[420px] rounded-2xl border border-border bg-surface p-6 shadow-elevation-2 sm:p-8">
          <div className="mb-9 lg:hidden"><PoleXLogo /></div>
          <div className="mb-6 flex items-center justify-between">
            <span className="inline-flex items-center gap-2 rounded-md bg-accent px-2.5 py-1.5 font-mono text-[9px] font-medium uppercase tracking-[0.1em] text-accent-foreground">
              <LockKeyhole className="h-3.5 w-3.5" /> Secure workspace
            </span>
            <span className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">Company access</span>
          </div>
          <h2 className="font-display text-[26px] font-bold leading-tight tracking-[-0.035em] text-foreground">
            {sentEmail ? "Verify your company email" : "Welcome back, engineer"}
          </h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {sentEmail ? `Enter the six-digit code sent to ${sentEmail}` : "Use your @spatialalphabet.com or @spatialalphabet.net email."}
          </p>

          <form onSubmit={sentEmail ? verifyCode : sendCode} className="mt-8 space-y-5">
            {!sentEmail ? (
              <div>
                <label htmlFor="company-email" className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-foreground">Company email</label>
                <div className="relative mt-2">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input id="company-email" type="email" required autoComplete="email" value={email}
                    onChange={(e) => setEmail(e.target.value)} placeholder="you@spatialalphabet.com"
                    className="h-12 w-full rounded-lg border border-input bg-background pl-10 pr-3 text-sm text-foreground shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/70 focus:border-primary focus:ring-2 focus:ring-ring/20" />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="company-otp" className="font-mono text-[10px] font-medium uppercase tracking-[0.08em] text-foreground">Six-digit verification code</label>
                <input id="company-otp" type="text" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6}
                  value={token} onChange={(e) => setToken(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="000000"
                  className="mt-2 h-14 w-full rounded-lg border border-input bg-background px-3 text-center font-mono text-2xl font-medium tracking-[0.35em] text-foreground shadow-sm outline-none transition-[border-color,box-shadow] focus:border-primary focus:ring-2 focus:ring-ring/20" />
                <p className="mt-2 font-mono text-[10px] text-muted-foreground" aria-live="off">
                  {expires > 0 ? `Code expires in ${Math.floor(expires / 60)}:${String(expires % 60).padStart(2, "0")}` : "Code expired. Request a new code."}
                </p>
              </div>
            )}
            {error && <p role="alert" className="rounded-md border border-destructive/20 bg-destructive/5 p-3 text-xs leading-5 text-destructive">{error}</p>}
            {notice && <p role="status" className="rounded-md border border-success/20 bg-success/5 p-3 text-xs leading-5 text-success">{notice}</p>}
            <Button type="submit" size="lg" disabled={loading || (Boolean(sentEmail) && (expires === 0 || !isSixDigitOtp(token)))} className="h-12 w-full rounded-lg">
              {sentEmail ? <ShieldCheck /> : <Mail />}
              {loading ? "Please wait…" : sentEmail ? "Verify and enter workspace" : "Send verification code"}
            </Button>
          </form>
          {sentEmail && <div className="mt-4 space-y-2">
            <Button variant="outline" className="h-11 w-full rounded-lg" disabled={loading || remaining > 0} onClick={() => void sendCode()}>
              <RefreshCw />{remaining > 0 ? `Resend code in ${remaining}s` : "Resend code"}
            </Button>
            <Button variant="link" className="w-full" disabled={loading} onClick={() => { setSentEmail(""); setToken(""); setError(""); setNotice(""); }}>
              Change company email
            </Button>
          </div>}
          <div className="mt-8 border-t border-border pt-5 text-center font-mono text-[9px] uppercase leading-5 tracking-[0.08em] text-muted-foreground">
            Spatial Alphabet<br />Verified company email access only
          </div>
        </div>
      </section>
    </div>
  );
}
