# MCCARTY-Style Plan & Profile Sheet

## Build

- Rebalance the drawing to match the reference: aerial/plan view across the upper band, a larger station-aligned profile grid below, and a compact footer.
- Render publication-style structure callout boxes with name, station, height, and elevation; place pole labels beside their profile symbols.
- Draw engineering span curves, ground lines, span-length labels, and vertical clearance dimensions using clear witness lines and arrow/tick symbols.
- Add the reference-style horizontal/vertical scale panel, rotated station labels, dual elevation readability, plan/profile legends, general notes, disclaimer, review status, and detailed title block.
- Keep every element driven by current project data and layer toggles, including project poles, roads, alignments, elevations, colors, and editable title fields.

## Technical details

- Extend the sheet data model only where necessary for richer labels and footer metadata, using backward-compatible optional fields.
- Update the SVG renderer so on-screen, PNG, print, and vector PDF outputs share the same geometry.
- Keep existing pan, zoom, drag-to-edit, layer controls, project/sample data selection, and export actions intact.

## Verification

- Run focused type/tests and render the page at a desktop engineering-sheet viewport.
- Confirm plan/profile proportions, no overlapping labels, visible legends/title block, and successful PDF/PNG-ready SVG rendering.
