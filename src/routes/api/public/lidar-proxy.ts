// Streams public USGS lidar tiles to the browser (USGS download hosts don't
// send CORS headers). Only USGS hosts and .las/.laz paths are allowed, so this
// cannot be used as an open proxy. The body is streamed, never buffered.

import { createFileRoute } from "@tanstack/react-router";
import { verifyCompanyRequest } from "@/lib/company-auth.server";

const ALLOWED_HOSTS = new Set(["rockyweb.usgs.gov", "prd-tnm.s3.amazonaws.com"]);
const MAX_BYTES = 400 * 1024 * 1024;

export const Route = createFileRoute("/api/public/lidar-proxy")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        await verifyCompanyRequest(request);
        const target = new URL(request.url).searchParams.get("url") ?? "";
        let u: URL;
        try { u = new URL(target); } catch { return new Response("Invalid url", { status: 400 }); }
        if (u.protocol !== "https:" || !ALLOWED_HOSTS.has(u.hostname) || !/\.(laz|las)$/i.test(u.pathname)) {
          return new Response("Only USGS lidar tiles can be downloaded through this route.", { status: 403 });
        }
        const range = request.headers.get("range");
        const safeRange = range && /^bytes=\d+-\d*$/.test(range) ? range : null;
        // USGS servers sometimes refuse or time out connections; retry briefly,
        // then report a clear gateway error instead of crashing the route.
        let up: Response | null = null; let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3 && !up; attempt++) {
          try { up = await fetch(u.toString(), safeRange ? { headers: { Range: safeRange } } : undefined); }
          catch (e) { lastErr = e; if (attempt < 2) await new Promise((r) => setTimeout(r, 1000 * (attempt + 1))); }
        }
        if (!up) {
          console.error("lidar-proxy: USGS unreachable", lastErr);
          return new Response("The USGS download server did not respond (connection timed out). Please try again in a few minutes.", { status: 504, headers: { "Content-Type": "text/plain" } });
        }
        if (up.status === 404 || up.status === 410) return new Response("USGS no longer has this file (link expired or removed).", { status: up.status });
        if (!up.ok || !up.body) return new Response(`USGS returned HTTP ${up.status}`, { status: 502 });
        const cr = up.status === 206 ? up.headers.get("content-range") : null;
        const len = Number(up.headers.get("content-length") ?? 0);
        const totalMatch = cr?.match(/\/(\d+)$/);
        const full = totalMatch ? Number(totalMatch[1]) : len;
        if (full > MAX_BYTES) return new Response(`Tile is ${(full / 1e6).toFixed(0)} MB; the limit is ${MAX_BYTES / 1e6} MB.`, { status: 413 });
        const h = new Headers({ "Content-Type": "application/octet-stream", "Cache-Control": "private, no-store", "Accept-Ranges": up.headers.get("accept-ranges") === "bytes" || cr ? "bytes" : "none" });
        if (len) h.set("Content-Length", String(len));
        if (cr) h.set("Content-Range", cr);
        return new Response(up.body, { status: cr ? 206 : 200, headers: h });
      },
    },
  },
});
