# PDF-driven pole creation, dead-end support & phase configurations

Extends the existing Add Pole flow without changing how it works today. Everything new sits behind new choices in the Add Pole dialog; the current manual path stays byte-for-byte the same.

## 1. Pole assembly configuration model

A single structured description of a pole and everything on it — pole (type, height, class, dimensions), crossarms (type, length, mount height, offset), insulators (type, dimensions, slot, position, orientation), equipment (type, dimensions, mount height, side, orientation), plus a per-field provenance tag (`pdf` / `default` / `manual`) and a list of fields that could not be detected.

This config is the single source the 3D scene builds from. A converter turns it into the existing `PoleState` + `Attachment[]` shape, so the current 3D renderer, editing panels and exports keep working unchanged.

## 2. PDF → pole assembly

- Extend the existing AI PDF extraction so it also returns, per pole: crossarm entries (length, type, mount height), insulator entries (type, slot spacing, orientation, dead-end vs tangent), equipment entries (transformer, cutout/fuse, arrester, bracket, riser, streetlight) with dimensions and mounting heights, plus drawing-scale hints when the PDF is a dimensioned drawing.
- The extractor never invents values: missing fields come back explicitly flagged as undetected.
- New "Review extracted design" step: a table of every pole and component with the detected value, its source badge, and an editable field for anything missing or wrong. Undetected values are highlighted and must be filled or explicitly left as a default before "Generate pole".
- On confirm, the assembly config is converted to poles/attachments and inserted into the design at the chosen coordinates, then selected so the user lands on it in 3D.

## 3. Add Pole UI flow

The Add Pole dialog gets a mode selector at the top:

```text
Add Pole
 ├── Manual configuration   (existing flow, unchanged)
 ├── Upload PDF             (extract → review → generate)
 └── Upload photo           (image-based structure detection)
```

Manual mode keeps the current coordinate prompt, pole type and assembly-unit placement exactly as-is, with a new optional "Structure configuration" section (below).

## 4. Distribution phase configurations

In manual mode, a phase selector: Single / Two / Three phase, optionally with neutral. Choosing one automatically places the right crossarm, insulator count and phase spacing from the existing assembly-unit catalog (A/B/C families already encode phases, crossarm length, insulator type/qty and spacing). Changing the selection on an existing pole re-lays the framing out: insulator slots, spacing and conductor endpoints all update, and existing spans re-bind to the nearest matching phase endpoint rather than being dropped.

## 5. Dead-end poles

New structure type alongside tangent, with configurations: left dead-end, right dead-end, double dead-end, corner, vertical, horizontal. Each is a layout rule, not a fixed position list — it seeds insulator positions/orientation and then every insulator remains fully editable:

- move along the arm and up/down the pole
- change orientation (yaw/tilt) and mounting side
- flip and rotate the whole assembly
- drag insulators directly in the 3D view (reusing the existing pole-drag interaction)

Dead-end insulators render as horizontal strain/dead-end strings pulling in the span direction (matching the reference photo: paired suspension discs on each arm end, angled with the conductor, with the bracket/clevis at the arm tip), rather than upright pin insulators.

## 6. 3D rendering from configuration

The scene already derives geometry from attachment props; this work extends it so dimensions that exist in the config are always used instead of placeholders — crossarm length/thickness/material, insulator overall length and disc count, transformer kVA-driven can size, cutout/arrester/bracket geometry. Any change to height, arm size, insulator type, equipment type/dimensions, mounting height, position or orientation updates the model immediately (already the behaviour for existing fields; new fields join the same path).

## 7. Image-based dead-end recreation

Photo upload in Add Pole runs the existing vision analysis extended to report pole type, crossarm type/count, dead-end brackets, insulator arrangement (count, type, orientation) and conductor count. The result goes through the same review-and-edit step as the PDF path before generating the pole.

## Technical notes

- New `src/lib/pole-assembly/model.ts` (config types + provenance), `to-pole-state.ts` (config → `PoleState`), `framing.ts` (phase + dead-end layout rules, shared by manual and PDF paths).
- Extends `src/lib/pdf-extract.functions.ts` (richer JSON schema, undetected-field reporting) and `src/lib/photo-analyze.functions.ts`.
- New `ExtractionReviewDialog` component; Add Pole dialog in `src/routes/_app.pole-designer.tsx` gains the mode selector.
- New mesh work in the existing scene for dead-end strings, cutouts and brackets.
- Vitest coverage for framing layout rules and PDF-config conversion; `tsgo` clean.

## Out of scope for this pass

Persisting assembly configs to the backend as a new table — the poles keep using the current design persistence.
