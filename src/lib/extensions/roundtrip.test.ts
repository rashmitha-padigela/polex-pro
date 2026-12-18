import { test, expect } from "vitest";
import JSZip from "jszip";
import { psiShareTemplate, newExtensionTemplate, packExtension, unpackExtension } from "@/lib/extensions/format";
import { parseLocalProjectFile, buildLocalProjectFile } from "@/lib/local-project-file";
test("roundtrip + traversal", async () => {
  const t = newExtensionTemplate("Demo", "Me");
  t.files.push({ path: "assets/a.png", kind: "binary", content: "iVBORw0KGgo=" });
  const b = await packExtension(t);
  const r = await unpackExtension(await b.arrayBuffer());
  expect(r.validation.ok).toBe(true);
  expect(r.files).toEqual(t.files);
  expect(r.manifest!.extensionId).toBe(t.manifest.extensionId);
  const z = await JSZip.loadAsync(await b.arrayBuffer()); z.file("files/../evil.js", "x");
  const bad = await unpackExtension(await z.generateAsync({ type: "arraybuffer" }));
  expect(bad.validation.ok).toBe(false);
});

test("packs a .psi project inside a .poleshight and restores it exactly", async () => {
  const t = psiShareTemplate("Share", "me");
  const psi = buildLocalProjectFile({ poles: [{ id: "a", h: 45 }], spans: [{ from: "a", to: "b" }] }, "demo");
  t.files.push({ path: "data/project.json", kind: "text", content: JSON.stringify(psi) });
  const b = await packExtension(t);
  const r = await unpackExtension(await b.arrayBuffer());
  expect(r.validation.ok).toBe(true);
  const f = r.files.find((x) => x.path === "data/project.json")!;
  expect(parseLocalProjectFile(f.content).design.poles).toEqual([{ id: "a", h: 45 }]);
});
