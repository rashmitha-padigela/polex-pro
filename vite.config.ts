// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    // Keep a single `three` instance so the dev click-to-source patch applies everywhere.
    resolve: { dedupe: ["three"] },
    plugins: [
      {
        // The dev click-to-source tagger adds `data-tsd-source` to every JSX
        // element. react-three-fiber treats the dash as a pierced property
        // path (`data` -> `tsd` -> `source`) and throws
        // `R3F: Cannot set "data-tsd-source"...`, blanking the 3D canvas.
        // Strip the tag from the 3D files only; every other file keeps
        // click-to-source.
        name: "strip-tsd-source-in-three-files",
        enforce: "post" as const,
        transform(code: string, id: string) {
          if (!/src[\\/](routes[\\/]_app\.pole-designer|components[\\/]pole-designer[\\/])/.test(id)) return null;
          if (!code.includes("data-tsd-source")) return null;
          const out = code
            .replace(/\s*"data-tsd-source":\s*"[^"]*",?/g, "")
            .replace(/\s*data-tsd-source="[^"]*"/g, "");
          return { code: out, map: null };
        },
      },
    ],
  },
});


