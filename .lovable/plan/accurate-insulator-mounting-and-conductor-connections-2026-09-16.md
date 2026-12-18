# Accurate insulator mounting and conductor connections

## Goal
Make every insulator visibly and logically attached to its intended cross-arm or pole mount, keep conductors terminating at the real insulator terminal, and prevent invalid or duplicate relationships without changing the established workflow.

## Implementation

1. **Use one authoritative mounting calculation**
   - Add a focused geometry utility that resolves, for each insulator, its parent structure, mounting point, mounting axis, body orientation, and conductor terminal.
   - Apply the cross-arm’s full transform—side, rotation, tilt, height, length, thickness, phase spacing, and manual offset—so rendering, dragging, dimensions, and wire endpoints all use identical coordinates.
   - Keep pole-top and pole-side units on dedicated pole mounting points instead of falling back to a generic position.

2. **Render continuous physical assemblies**
   - Render the bolt, washer/bracket, insulator body, and terminal from the resolved mounting frame for every insulator type.
   - Preserve the separate Transmission and Distribution Dead End Insulator shapes and existing visual language.
   - Keep every insulator as an independent selectable object; no merging with cross-arms.
   - Retain the Follow Crossarm Rotation control, while always keeping the mounting point attached: ON follows arm position and orientation; OFF keeps the insulator’s own orientation while its fastener remains seated on the moved arm.

3. **Keep conductors on the real terminals**
   - Resolve `ins:<id>` endpoints to the transformed conductor terminal, including cross-arm rotation/tilt, insulator bolt rotation, dead-end direction, and pole movement.
   - Match automatic wiring by conductor class, phase, and stable slot order so phases do not cross or attach to the wrong unit.
   - Remove phantom cross-arm endpoints whenever explicit insulator objects exist.

4. **Protect relationship integrity during edits and imports**
   - Normalize cross-arm-mounted insulators to a valid parent, legal slot/manual offset, aligned height, and unique attachment ID while preserving existing IDs and user choices.
   - When a cross-arm is resized, moved, or rotated, recompute dependent mount and terminal positions without moving unrelated poles or components.
   - When reparenting or dragging an insulator, snap to a valid unoccupied point and update its cross-arm ID, slot/offset, mount side, and vertical position together.
   - Prevent or clean dangling conductor references when an insulator or its parent arm is removed; do not create duplicate insulators.
   - Apply the same normalization to manual creation, automatic placement, PDF/photo assembly creation, and network import.

5. **Validate and test representative configurations**
   - Add pure tests for tangent three-phase arms, resized/rotated/tilted arms, pole-top and pole-side mounts, suspension units, single/double/corner dead ends, Distribution Dead End, auto-placed assembly units, and imported multi-insulator networks.
   - Assert unique IDs, valid parent relationships, non-overlapping slot positions, exact mount contact, correct phase-to-phase endpoints, transformed terminal positions, and no dangling span references.
   - Run the focused and full test suites, then inspect several live 3D configurations at desktop and mobile sizes to confirm there are no floating, overlapping, missing, or crossed connections.

## Technical notes
- Keep the existing `PoleState`, `Attachment`, and `Span` data structures; this is a relationship/geometry correction, not a model migration.
- Use deterministic pure helpers for coordinate and validation logic so the 3D scene and tests cannot diverge.
- Existing camera controls, selection behavior, property panels, automatic placement, import review, sag, and clearance features remain intact.
