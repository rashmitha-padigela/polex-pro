// Standards-compliant DXF structural validator + repair engine.
//
// Used in two places:
//   • Export — buildDxf() self-checks its own output before the file is handed
//     to the user. Any structural error aborts the export with an exact reason.
//   • Import — parseDxf() runs the same checker over the incoming file, repairs
//     what it safely can (duplicate handles, dangling owners, unknown layers,
//     missing sections) and reports the rest instead of crashing.
//
// The checks mirror the Autodesk DXF reference for AC1032 (AutoCAD 2018) and
// the conditions AutoCAD's AUDIT/RECOVER actually complains about.

export type DxfIssueSeverity = "error" | "warning" | "info";

export interface DxfIssue {
  severity: DxfIssueSeverity;
  code: string;
  message: string;
  /** 1-based line number of the group code that triggered the issue. */
  line?: number;
  /** Set when the repair pass fixed this automatically. */
  repaired?: boolean;
}

export interface DxfValidationReport {
  ok: boolean;                 // no errors (warnings allowed)
  issues: DxfIssue[];
  stats: {
    pairs: number;
    sections: string[];
    entities: number;
    blocks: number;
    layers: number;
    handles: number;
    maxHandle: number;
  };
}

export interface DxfRepairResult extends DxfValidationReport {
  /** Repaired DXF text. Identical to the input when nothing needed fixing. */
  text: string;
  repairs: number;
}

interface Pair { code: number; value: string; line: number }

const SECTION_ORDER = ["HEADER", "CLASSES", "TABLES", "BLOCKS", "ENTITIES", "OBJECTS", "THUMBNAILIMAGE", "ACDSDATA"];
const REQUIRED_SECTIONS = ["HEADER", "TABLES", "ENTITIES"];

/** Group codes whose value must parse as a finite number. */
function isNumericCode(c: number): boolean {
  return (c >= 10 && c <= 59)      // coordinates + floats
    || (c >= 60 && c <= 79)        // 16-bit ints
    || (c >= 90 && c <= 99)        // 32-bit ints
    || (c >= 140 && c <= 179)      // doubles
    || (c >= 210 && c <= 239)      // extrusion doubles
    || (c >= 270 && c <= 289)      // 16-bit ints
    || (c >= 290 && c <= 299)      // booleans
    || (c >= 370 && c <= 389)      // 16-bit ints
    || (c >= 400 && c <= 409)      // 16-bit ints
    || (c >= 1010 && c <= 1059);   // extended data doubles
}

/** Handle-valued group codes (hex strings). */
const HANDLE_DEF_CODES = new Set([5, 105]);
const HANDLE_REF_CODES = new Set([320, 330, 331, 340, 341, 342, 343, 344, 345, 346, 347, 348, 349, 350, 360]);

export function tokenizeDxf(text: string): { pairs: Pair[]; issues: DxfIssue[] } {
  const issues: DxfIssue[] = [];
  // Handle CR/LF, bare LF, and bare CR line endings.
  const lines = text.split(/\r\n|\r|\n/);
  const pairs: Pair[] = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    const rawCode = lines[i].trim();
    if (rawCode === "" && lines[i + 1]?.trim() === "") continue;
    const code = Number(rawCode);
    if (!Number.isInteger(code) || code < 0 || code > 1071) {
      issues.push({
        severity: "error", code: "bad_group_code", line: i + 1,
        message: `Line ${i + 1}: "${lines[i]}" is not a valid DXF group code.`,
      });
      // Attempt resync: skip one line and retry alignment.
      i -= 1;
      continue;
    }
    pairs.push({ code, value: lines[i + 1] ?? "", line: i + 1 });
  }
  return { pairs, issues };
}

/**
 * Full structural validation of a DXF document.
 * Pure read-only: never mutates the input.
 */
export function validateDxfText(text: string): DxfValidationReport {
  const { pairs, issues } = tokenizeDxf(text);
  const state = analyze(pairs, issues);
  return {
    ok: !issues.some((i) => i.severity === "error"),
    issues,
    stats: state.stats,
  };
}

interface AnalyzeState {
  stats: DxfValidationReport["stats"];
  handles: Map<string, number>;      // handle → pair index
  ownerRefs: Array<{ handle: string; line: number }>;
  layerNames: Set<string>;
  layerRefs: Array<{ name: string; line: number }>;
  blockNames: Set<string>;
  insertRefs: Array<{ name: string; line: number }>;
  styleNames: Set<string>;
  styleRefs: Array<{ name: string; line: number }>;
  handSeed: string | null;
}

function analyze(pairs: Pair[], issues: DxfIssue[]): AnalyzeState {
  const st: AnalyzeState = {
    stats: { pairs: pairs.length, sections: [], entities: 0, blocks: 0, layers: 0, handles: 0, maxHandle: 0 },
    handles: new Map(), ownerRefs: [], layerNames: new Set(["0"]), layerRefs: [],
    blockNames: new Set(), insertRefs: [], styleNames: new Set(["STANDARD"]), styleRefs: [],
    handSeed: null,
  };

  let section: string | null = null;
  let table: string | null = null;
  let currentEntity: string | null = null;
  let sectionDepth = 0;
  let tableDepth = 0;
  let blockDepth = 0;
  let sawEof = false;
  let pendingHeaderVar: string | null = null;

  for (let i = 0; i < pairs.length; i++) {
    const { code, value, line } = pairs[i];

    if (isNumericCode(code) && value.trim() !== "") {
      const n = Number(value);
      if (!Number.isFinite(n)) {
        issues.push({ severity: "error", code: "non_numeric_value", line, message: `Line ${line}: group code ${code} requires a number but got "${value}".` });
      } else if ((code >= 10 && code <= 39) && Math.abs(n) > 1e15) {
        issues.push({ severity: "error", code: "coordinate_out_of_range", line, message: `Line ${line}: coordinate ${n} is outside the range AutoCAD accepts.` });
      }
    }

    // HEADER variables reuse handle/reference group codes as plain values
    // ($HANDSEED writes code 5) — they are not object definitions.
    if (HANDLE_DEF_CODES.has(code) && section !== "HEADER") {

      const hx = value.trim().toUpperCase();
      if (!/^[0-9A-F]{1,16}$/.test(hx)) {
        issues.push({ severity: "error", code: "bad_handle", line, message: `Line ${line}: "${value}" is not a valid hexadecimal handle.` });
      } else if (hx === "0") {
        issues.push({ severity: "error", code: "zero_handle", line, message: `Line ${line}: handle 0 is reserved and cannot be assigned to an object.` });
      } else if (st.handles.has(hx)) {
        issues.push({ severity: "error", code: "duplicate_handle", line, message: `Line ${line}: handle ${hx} is used more than once (first at line ${st.handles.get(hx)}).` });
      } else {
        st.handles.set(hx, line);
        st.stats.maxHandle = Math.max(st.stats.maxHandle, parseInt(hx, 16));
      }
    } else if (HANDLE_REF_CODES.has(code) && section !== "HEADER") {

      const hx = value.trim().toUpperCase();
      if (hx && hx !== "0" && /^[0-9A-F]{1,16}$/.test(hx)) st.ownerRefs.push({ handle: hx, line });
      else if (hx && hx !== "0") {
        issues.push({ severity: "error", code: "bad_handle_reference", line, message: `Line ${line}: reference "${value}" on group code ${code} is not a valid handle.` });
      }
    }

    if (code === 9) { pendingHeaderVar = value.trim(); continue; }
    if (section === "HEADER" && pendingHeaderVar === "$HANDSEED" && code === 5) {
      st.handSeed = value.trim().toUpperCase();
    }

    if (code !== 0 && code !== 2) continue;

    if (code === 0) {
      currentEntity = value.trim().toUpperCase();
      switch (currentEntity) {
        case "SECTION": sectionDepth++; section = null; break;
        case "ENDSEC":
          sectionDepth--; section = null; table = null;
          if (sectionDepth < 0) issues.push({ severity: "error", code: "unbalanced_endsec", line, message: `Line ${line}: ENDSEC without a matching SECTION.` });
          break;
        case "TABLE": tableDepth++; break;
        case "ENDTAB":
          tableDepth--; table = null;
          if (tableDepth < 0) issues.push({ severity: "error", code: "unbalanced_endtab", line, message: `Line ${line}: ENDTAB without a matching TABLE.` });
          break;
        case "BLOCK": blockDepth++; st.stats.blocks++; break;
        case "ENDBLK":
          blockDepth--;
          if (blockDepth < 0) issues.push({ severity: "error", code: "unbalanced_endblk", line, message: `Line ${line}: ENDBLK without a matching BLOCK.` });
          break;
        case "EOF": sawEof = true; break;
        default:
          if (section === "ENTITIES") st.stats.entities++;
      }
      continue;
    }

    // code === 2 — section name, table name, layer/block/record name
    const name = value.trim();
    if (currentEntity === "SECTION" && !section) {
      section = name.toUpperCase();
      st.stats.sections.push(section);
      if (!SECTION_ORDER.includes(section)) {
        issues.push({ severity: "warning", code: "unknown_section", line, message: `Line ${line}: unknown section "${section}" — AutoCAD will ignore it.` });
      }
      continue;
    }
    if (currentEntity === "TABLE" && !table) { table = name.toUpperCase(); continue; }
    if (currentEntity === "LAYER" && table === "LAYER") {
      if (!name) issues.push({ severity: "error", code: "unnamed_layer", line, message: `Line ${line}: LAYER table record has no name.` });
      else if (/[<>/\\":;?*|=`]/.test(name)) issues.push({ severity: "error", code: "illegal_layer_name", line, message: `Line ${line}: layer name "${name}" contains characters AutoCAD rejects.` });
      else { st.layerNames.add(name); st.stats.layers++; }
      continue;
    }
    if (currentEntity === "STYLE" && table === "STYLE") { st.styleNames.add(name.toUpperCase()); continue; }
    if (currentEntity === "BLOCK_RECORD" && table === "BLOCK_RECORD") { st.blockNames.add(name.toUpperCase()); continue; }
    if (currentEntity === "BLOCK") { st.blockNames.add(name.toUpperCase()); continue; }
    if (currentEntity === "INSERT") { st.insertRefs.push({ name: name.toUpperCase(), line }); continue; }
  }

  // Layer + text-style references (second pass so table records are known).
  // Skipped inside TABLES (definitions, not references), inside HEADER
  // ($CLAYER/$TEXTSTYLE are values), and on LAYOUT/PLOTSETTINGS objects where
  // group code 7 is a plot-style-sheet name rather than a text style.
  let sectionSkip = false;
  let entitySkip = false;
  let ent: string | null = null;
  for (const { code, value, line } of pairs) {
    if (code === 0) {
      const v = value.trim().toUpperCase();
      ent = v;
      if (v === "SECTION") sectionSkip = false;
      entitySkip = v === "LAYOUT" || v === "PLOTSETTINGS";
      continue;
    }
    if (code === 2 && ent === "SECTION") {
      const s = value.trim().toUpperCase();
      sectionSkip = s === "TABLES" || s === "HEADER";
      continue;
    }
    if (sectionSkip || entitySkip) continue;
    if (code === 8 && value.trim() !== "") st.layerRefs.push({ name: value.trim(), line });
    if (code === 7 && value.trim() !== "") st.styleRefs.push({ name: value.trim().toUpperCase(), line });
  }



  st.stats.handles = st.handles.size;

  if (sectionDepth !== 0) issues.push({ severity: "error", code: "unclosed_section", message: `A SECTION is never closed with ENDSEC (${sectionDepth} open).` });
  if (tableDepth !== 0) issues.push({ severity: "error", code: "unclosed_table", message: `A TABLE is never closed with ENDTAB (${tableDepth} open).` });
  if (blockDepth !== 0) issues.push({ severity: "error", code: "unclosed_block", message: `A BLOCK is never closed with ENDBLK (${blockDepth} open).` });
  if (!sawEof) issues.push({ severity: "error", code: "missing_eof", message: "File does not end with an EOF marker." });

  for (const req of REQUIRED_SECTIONS) {
    if (!st.stats.sections.includes(req)) {
      issues.push({ severity: req === "ENTITIES" ? "warning" : "error", code: "missing_section", message: `Required ${req} section is missing.` });
    }
  }

  // Section order must be monotonically increasing per the DXF spec.
  const seen = st.stats.sections.map((s) => SECTION_ORDER.indexOf(s)).filter((n) => n >= 0);
  for (let i = 1; i < seen.length; i++) {
    if (seen[i] < seen[i - 1]) {
      issues.push({ severity: "error", code: "section_order", message: `Sections are out of order: ${st.stats.sections.join(" → ")}. AutoCAD requires HEADER, CLASSES, TABLES, BLOCKS, ENTITIES, OBJECTS.` });
      break;
    }
  }

  for (const ref of st.ownerRefs) {
    if (!st.handles.has(ref.handle)) {
      issues.push({ severity: "error", code: "dangling_reference", line: ref.line, message: `Line ${ref.line}: reference to handle ${ref.handle}, which no object defines.` });
    }
  }
  for (const ref of st.layerRefs) {
    if (!st.layerNames.has(ref.name)) {
      issues.push({ severity: "error", code: "unknown_layer_reference", line: ref.line, message: `Line ${ref.line}: entity is on layer "${ref.name}", which is not defined in the LAYER table.` });
    }
  }
  for (const ref of st.styleRefs) {
    if (!st.styleNames.has(ref.name)) {
      issues.push({ severity: "error", code: "unknown_style_reference", line: ref.line, message: `Line ${ref.line}: text style "${ref.name}" is not defined in the STYLE table.` });
    }
  }
  for (const ref of st.insertRefs) {
    if (!st.blockNames.has(ref.name)) {
      issues.push({ severity: "error", code: "missing_block_definition", line: ref.line, message: `Line ${ref.line}: INSERT references block "${ref.name}", which has no BLOCK definition.` });
    }
  }
  if (st.handSeed) {
    const seed = parseInt(st.handSeed, 16);
    if (Number.isFinite(seed) && seed <= st.stats.maxHandle) {
      issues.push({ severity: "error", code: "handseed_too_low", message: `$HANDSEED (${st.handSeed}) must be greater than the largest handle in the file (${st.stats.maxHandle.toString(16).toUpperCase()}).` });
    }
  }

  return st;
}

/**
 * Validate and, where safe, repair a DXF document.
 * Repairs applied:
 *   • duplicate handles → reassigned above the current maximum
 *   • dangling owner/pointer references → dropped (object becomes root-owned)
 *   • entities on undefined layers → remapped to layer "0"
 *   • undefined text styles → remapped to STANDARD
 *   • non-finite coordinates → 0
 *   • missing EOF → appended
 */
export function repairDxfText(text: string): DxfRepairResult {
  const first = validateDxfText(text);
  if (first.ok) return { ...first, text, repairs: 0 };

  const { pairs } = tokenizeDxf(text);
  const pre = analyze(pairs, []);
  const known = new Set(pre.handles.keys());
  const issues: DxfIssue[] = [];
  let repairs = 0;
  let nextHandle = Math.max(pre.stats.maxHandle, 0xff) + 1;
  const seenHandles = new Set<string>();
  const out: Pair[] = [];

  // Blocks/layers/styles present after the first pass — used for remapping.
  const layerNames = pre.layerNames;
  const styleNames = pre.styleNames;
  const blockNames = pre.blockNames;

  let sawEof = false;
  for (const pr of pairs) {
    let { value } = pr;
    const { code, line } = pr;

    if (code === 0 && value.trim().toUpperCase() === "EOF") sawEof = true;

    if (HANDLE_DEF_CODES.has(code)) {
      const hx = value.trim().toUpperCase();
      if (!/^[0-9A-F]{1,16}$/.test(hx) || hx === "0" || seenHandles.has(hx)) {
        const fresh = (nextHandle++).toString(16).toUpperCase();
        issues.push({ severity: "warning", code: "handle_reassigned", line, repaired: true, message: `Line ${line}: invalid or duplicate handle "${value}" reassigned to ${fresh}.` });
        value = fresh; repairs++;
        known.add(fresh);
      }
      seenHandles.add(value.trim().toUpperCase());
    } else if (HANDLE_REF_CODES.has(code)) {
      const hx = value.trim().toUpperCase();
      if (hx && hx !== "0" && !known.has(hx)) {
        issues.push({ severity: "warning", code: "dangling_reference_dropped", line, repaired: true, message: `Line ${line}: dropped reference to missing handle ${hx}.` });
        repairs++;
        continue; // omit the pair entirely
      }
    } else if (code === 8) {
      const name = value.trim();
      if (!layerNames.has(name)) {
        issues.push({ severity: "warning", code: "layer_remapped", line, repaired: true, message: `Line ${line}: undefined layer "${name}" remapped to layer 0.` });
        value = "0"; repairs++;
      }
    } else if (code === 7) {
      const name = value.trim().toUpperCase();
      if (!styleNames.has(name)) {
        issues.push({ severity: "warning", code: "style_remapped", line, repaired: true, message: `Line ${line}: undefined text style "${name}" remapped to STANDARD.` });
        value = "STANDARD"; repairs++;
      }
    } else if (isNumericCode(code) && value.trim() !== "" && !Number.isFinite(Number(value))) {
      issues.push({ severity: "warning", code: "value_zeroed", line, repaired: true, message: `Line ${line}: non-numeric value "${value}" on group code ${code} replaced with 0.` });
      value = "0"; repairs++;
    }

    out.push({ code, value, line });
  }

  // Drop INSERTs whose block definition is missing (AutoCAD hard-errors).
  const cleaned: Pair[] = [];
  for (let i = 0; i < out.length; i++) {
    if (out[i].code === 0 && out[i].value.trim().toUpperCase() === "INSERT") {
      let blockName: string | null = null;
      for (let j = i + 1; j < out.length && out[j].code !== 0; j++) {
        if (out[j].code === 2) { blockName = out[j].value.trim().toUpperCase(); break; }
      }
      if (blockName && !blockNames.has(blockName)) {
        issues.push({ severity: "warning", code: "insert_dropped", line: out[i].line, repaired: true, message: `Line ${out[i].line}: removed INSERT of undefined block "${blockName}".` });
        repairs++;
        i++;
        while (i < out.length && out[i].code !== 0) i++;
        i--;
        continue;
      }
    }
    cleaned.push(out[i]);
  }

  let repaired = cleaned.map((q) => `${q.code}\n${q.value}`).join("\n");
  if (!sawEof) {
    repaired += "\n0\nEOF";
    issues.push({ severity: "warning", code: "eof_added", repaired: true, message: "Appended the missing EOF marker." });
    repairs++;
  }
  repaired += "\n";

  // $HANDSEED must exceed every handle in the file or AutoCAD rebuilds them.
  {
    const probe = validateDxfText(repaired);
    if (probe.issues.some((i) => i.code === "handseed_too_low")) {
      const seed = (probe.stats.maxHandle + 0x1000).toString(16).toUpperCase();
      repaired = repaired.replace(/(9\n\$HANDSEED\n5\n)[^\n]*/, `$1${seed}`);
      issues.push({ severity: "warning", code: "handseed_fixed", repaired: true, message: `Raised $HANDSEED to ${seed}.` });
      repairs++;
    }
  }


  const after = validateDxfText(repaired);
  return {
    ok: after.ok,
    issues: [...issues, ...after.issues],
    stats: after.stats,
    text: repaired,
    repairs,
  };
}

/** Human-readable summary suitable for a toast or dialog. */
export function formatDxfIssues(issues: DxfIssue[], limit = 5): string {
  const errs = issues.filter((i) => i.severity === "error");
  const list = (errs.length ? errs : issues).slice(0, limit).map((i) => `• ${i.message}`);
  const extra = (errs.length ? errs : issues).length - list.length;
  return list.join("\n") + (extra > 0 ? `\n• …and ${extra} more` : "");
}
