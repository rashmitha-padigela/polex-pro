// Builds the isolated document an extension runs in. The iframe uses
// sandbox="allow-scripts" (no same-origin) so extension code cannot touch the
// app's cookies, storage, DOM, or session. A strict CSP blocks network unless
// the user granted the "network" permission.
import type { Extension } from "./format";

const esc = (s: string) => s.replace(/<\/(script|style)/gi, "<\\/$1");
const MIME: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", svg: "image/svg+xml" };

export function buildSandboxDoc(ext: Extension): string {
  const byPath = new Map(ext.files.map((f) => [f.path, f]));
  const dataUrl = (p: string) => {
    const f = byPath.get(p); if (!f) return null;
    const ext2 = p.split(".").pop()!.toLowerCase();
    if (!MIME[ext2]) return null;
    return f.kind === "binary" ? `data:${MIME[ext2]};base64,${f.content}` : `data:${MIME[ext2]};charset=utf-8,${encodeURIComponent(f.content)}`;
  };
  let html = byPath.get(ext.manifest.entry)?.content ?? "<p>Missing entry file</p>";
  html = html.replace(/<link[^>]*href=["']([^"']+)["'][^>]*>/gi, (m, href) => {
    const f = byPath.get(href); return f && href.endsWith(".css") ? `<style>${esc(f.content)}</style>` : "";
  });
  html = html.replace(/<script([^>]*)src=["']([^"']+)["']([^>]*)><\/script>/gi, (m, _a, src) => {
    const f = byPath.get(src); return f && src.endsWith(".js") ? `<script>${esc(f.content)}<\/script>` : "";
  });
  html = html.replace(/(src|href)=["']([^"':]+\.(?:png|jpe?g|webp|gif|svg))["']/gi, (m, attr, p) => {
    const u = dataUrl(p); return u ? `${attr}="${u}"` : m;
  });
  const net = ext.grantedPermissions.includes("network") ? "https:" : "'none'";
  const csp = `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: ${net === "'none'" ? "" : "https:"}; font-src data:; connect-src ${net}; form-action 'none'; base-uri 'none'`;
  const bridge = `(function(){var n=0,p={},cbs=[];window.addEventListener("message",function(e){var d=e.data||{};if(d.__ps==="init"){cbs.forEach(function(c){c(d.payload)});window.__psInit=d.payload}else if(d.__ps==="res"&&p[d.id]){(d.error?p[d.id][1]:p[d.id][0])(d.error||d.result);delete p[d.id]}});
window.poleshight={ready:function(cb){window.__psInit?cb(window.__psInit):cbs.push(cb)},request:function(method,params){return new Promise(function(r,j){var id=++n;p[id]=[r,j];parent.postMessage({__ps:"req",id:id,method:method,params:params},"*")})}};})();`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><script>${bridge}<\/script></head><body>${html}</body></html>`;
}
