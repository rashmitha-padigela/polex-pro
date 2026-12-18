// Reads a PLS-CADD feature code table (.fea, text) supplied by the user.
// Only the code number and its name are taken; nothing else is inferred.

export interface FeatureCode { code: number; name: string }

export function parseFeaFile(text: string): FeatureCode[] {
  const lines = text.split(/\r?\n/);
  if (!/TYPE='FEA FILE'/i.test(lines[0] ?? "")) throw new Error("Not a valid feature code (.fea) file.");
  const out: FeatureCode[] = [];
  const seen = new Set<number>();
  for (let i = 1; i < lines.length - 1; i++) {
    const m = /^(\d+)(\s+-?\d+){6}\s*$/.exec(lines[i]);
    if (!m) continue;
    const name = lines[i + 1].trim();
    if (!name || /^-?\d/.test(name) || name.startsWith("INLINEDATA")) continue;
    const code = Number(m[1]);
    if (!seen.has(code)) { seen.add(code); out.push({ code, name }); }
    i++;
  }
  if (!out.length) throw new Error("No feature codes found in the file.");
  return out;
}
