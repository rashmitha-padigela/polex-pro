# PoleWise AI Roadmap

## In Progress
- [x] Smart Corridor: replace duplicate palette choices with existing catalogs and validated catalog references; unsupported categories block placement.
- [x] Smart Corridor: reuse Design unit assembly construction and terminal geometry for C1/C2/C3 and remaining catalog units, preserving legacy saved work.
- [x] Smart Corridor: validate reversible projection, local point scale/entered combined factor, WGS84 survey-ground alignment and shared distances; unsupported grids block application.
- [x] Smart Corridor: add per-vertex tile reprojection, camera LOD, maximum anisotropy/mipmaps, cursor coordinates and horizontal/slope measurement; no new page/tab.
- [x] Smart Corridor: run catalog, geometry, terrain and controls regressions plus isolated real-scene desktop/tablet/mobile tests.
- [ ] Smart Corridor: authenticated saved-project and real-device performance verification; test-user creation is rejected by company-only auth.
- [ ] Smart Corridor: exact full renderer parity (legacy hardware/brace detail); Design renderers remain private and need shared extraction without unrelated behavior changes.
- [ ] Smart Corridor: provider-specific USGS/Copernicus fallback, supplier-defined unit angle/voltage/guy-resultant rules and registered grid shifts; unavailable provider/rating/range data is not invented.
- [x] Smart Corridor Attribute Palette (Sections A-H, expand-on-tick equipment attributes/property sets, templates, mid-route apply scope), 2D map continuous placement with live preview/snapping/span split & merge, hierarchical Pole Unit Properties tree with Latitude-first/Easting-Northing coordinate editing, unified proj4 coordinate projection, and integrated 3D View with georeferenced toggleable Satellite/Street basemap draped on ground/TIN.
- [ ] Verify Smart Corridor live authenticated route in a signed-in company session; sandbox session redirects to required company OTP sign-in page without weakening auth.
- [x] Correct crossarm section resolution and optional zero ultimate pole ratings without fabricated strengths; 87 regressions passed and actual analysis panel/edit/PDF readback verified with entered test ratings. Missing stress still fails explicitly; no measured geometry or stored zero values changed.
- [ ] Verify crossarm and optional zero-rating fixes in the user's saved project; requesting-user session redirects to required company OTP, so authenticated saved-project readback remains blocked.
- [x] Correct insulator capacity units, crossarm-slot and mounted-cable load propagation and actionable validation reasons; focused regressions and isolated real-panel edit/PDF output verified without invented manufacturer capacities.
- [ ] Verify corrected insulator analysis in the user's saved company project; live Design View redirects to company OTP, so authenticated saved-project readback remains blocked.
- [x] Combine Plan & Profile alignments on one sheet with recorded or explicitly independent stationing, route-isolated ground, clean labels and validated clearance badges; regression tests and isolated browser switching verified at 1280px/837px/390px.
- [ ] Verify combined Plan & Profile with saved company data and satellite/PDF output; requesting-user session redirects to company OTP, so authenticated readback remains blocked.
- [x] Improve crossing alignment picker with full endpoint labels, structure counts, previous/next and compare-back controls, independent station ranges and review reasons; 31 regression tests and isolated real-picker switching at 1280px/837px/390px passed. Saved-company readback remains covered by the existing OTP blocker below.
- [x] Restore separate crossing-line profiles with selectable connected alignments, isolated stationing and projected crossing sections; focused regressions and isolated real-control 1280px/837px/390px alignment switching passed with unchanged plan links.
- [ ] Verify restored crossing-line profiles in the user's saved project; requesting-user session redirects to required company OTP, so saved-project readback remains unverified.
- [x] Synchronize existing compass, ground angle ring and ViewCube with GIS North (-Z), live camera bearings, preserved device heading editing, exact orthographic faces and quaternion transitions; 51 regressions and isolated real-control 1280px/390px/837px compass/ring clicks, all 26 directions, cube face and mouse navigation passed.
- [ ] Verify orientation synchronization in a saved company project and real-device touch/smoothness; requesting-user session redirects to required company OTP. In the preview, sign in and use the compass, ring and cube in 3D View; authentication unchanged.
- [x] Unify Design View into one 3D View, retaining detailed engineering geometry, LiDAR, exports and editing with shared ViewCube, orbit/pan/zoom, device selection/focus, reset/fit and diagnostics; 67 focused regressions and isolated real-scene desktop/mobile navigation passed.
- [ ] Verify unified 3D View in a saved company project and real-device smoothness; available requesting-user session redirects to company OTP. Isolated real-scene navigation and transformer selection/focus verified at 1280px and 390px; authentication unchanged.
- [x] Put Latitude (Y) before Longitude (X) in pole location properties, imported structure summaries, photo creation, and source/expected/computed accuracy coordinates; coordinate values and transformation tuple conventions remain unchanged. All 17 coordinate/CRS regressions passed; build OK.
- [ ] Verify coordinate ordering in the signed-in designer; the available requesting-user session redirects to company OTP sign-in, so live screen verification is blocked without weakening authentication.
- [x] Fix Google Maps coordinate format in Excel/CSV imports (separate Lat/Lng, combined Lat,Lng, GIS X/Y, validation, preview, dynamic attributes).
- [x] Implement World Coordinate System (CRS) Selection module using VITE_CRS_API_URL (dialog, categories, grid shift storage, PRJ identify, exact foot definitions, transform batches, accuracy verification, audit log).
- [ ] Verify live World CRS API requests against the user's deployed VITE_CRS_API_URL endpoint (not set in sandbox environment).
- [x] Implement Copy, Move, Duplicate, and Clone for poles, equipment/attachments, and associated assets (images, documents, spans) across locations and projects with full parent-child ID remapping, validation, clipboard support, and cloud/relational persistence.
- [ ] Verify cross-project Copy & Move UI readback in a saved company project; sandbox session redirects to the required company OTP sign-in page without weakening auth.
- [x] Complete separate opt-in Crossing Clearance with plan/profile dimensions, wire-pair review and existing PNG/PDF output; 23 regressions passed, isolated real-control desktop/934px toggle, selection and unchanged drawing storage verified. Height calculations and saved project data remain unchanged.
- [ ] Verify Crossing Clearance in the user's saved company project; available session is rejected by company OTP. Original McCarty import also lacks complete plan coordinates, elevations and transmission classification; no missing geometry is invented.
- [x] Upgrade Projects hub, lifecycle metadata, import preview, cloud-first design persistence, grid/list and analysis-backed metrics. 52 tests and isolated actual-page file preview/filter/mobile checks passed; no invented certification, route length or connectivity.
- [ ] Verify Projects create/import/save/open readback in a saved company project; requesting-user session is rejected by the required company OTP gate. Reference-only GIS/CAD retains drawing geometry; only authoritative native/attribution/network data reconstructs engineering poles.
- [x] Render hanging span/drop cables in the 3D pole view and share their parabolic geometry with elevation PDFs, including sag/tension labels and horizontal-shortening notes; 36 structural tests plus isolated real-control span/drop rendering and PDF inspection passed. Saved-company verification remains OTP-blocked.
- [x] Add export attribute validation, safe source-backed automatic/manual correction, original snapshots, before/after history, and PDF/Excel downloads. Isolated actual-panel library correction, restore, manual save, downloads and 390px layout verified; engineering regressions pass. Sessions travel with saved designs and local project files.
- [ ] Verify export corrections and AI manufacturer lookup in a saved company project; requesting-user session redirects to the company OTP page. Sign-in protections remain unchanged; no authenticated AI request could be verified.
- [x] Add line wire/guy/crossarm analysis, binary validation-aware verdicts, offscreen 3D PDF captures, dimensioned elevation and overlap-safe tables; 52 regressions passed, isolated real-designer selection and CSV/pole/line PDF exports verified, 3D placements and pagination inspected, narrow-screen width 390 px without page overflow. No invented capacities; complete NESC certification, anchor holding, guy sharing/pole relief and weather-dependent tension remain outside this calculation.
- [ ] Verify line analysis in a saved company project; requesting-user session redirects to company OTP, so authenticated project readback is blocked without weakening sign-in.
- [x] Add selected crossarm and insulator engineering attribute forms with category-specific library autofill and saved values; 55 regressions passed, isolated actual-designer saves/reload and both forms visually verified without runtime errors. Saved company-project verification remains blocked by the existing OTP gate.
- [x] Add full selected pole/equipment attribute editors with library autofill, validated save/reset, synchronized workbook values and vendor-neutral application labels; 85 regression tests passed, actual-designer isolated manual save/autofill/reload, equipment clearance rejection and export labels verified. Saved company-project access remains unverified; existing OTP gate unchanged.
- [x] Add seven-category attributes, workbook/CSV libraries, property-set/stock-number autofill, bulk edits, thirteen reference sheets plus hidden native round-trip data; 52 tests passed, isolated actual-designer pole/crossarm autofill and export/import readback verified, desktop/mobile table inspected, exported workbook has zero Excel errors.
- [ ] Verify attributes in a saved company project; requesting-user test session still redirects to company OTP. External reference-only design reconstruction needs explicit ownership/span data; library upload works without invented connectivity.
- [x] Add conductor bundle mirror/cycle, geometric untangling and 0.25 ft pole sweep, shared per-arm span alignment/manual locks, CAD actions/context menus/shortcuts, and DXF/KMZ alignment. 61 regression tests passed; isolated actual-designer mirror/cleanup persisted endpoint mappings with a rendered canvas. Mobile canvas rendered; page-level overflow in the isolated harness remains unverified in the authenticated shell.
- [ ] Verify Swipe Out in a saved company project; minted requesting-user session redirects to OTP sign-in. No authentication gate was weakened.
- [ ] Add certified automatic elevation/spacing and tension-based mounting-face selection; blocked pending approved utility framing/clearance criteria and load-case conventions. Heights remain unchanged; manual Flip Face is available and unresolved pole conflicts are reported rather than claimed solved.
- [x] Correct equipment-to-bracket gaps with continuous supports to actual body surfaces; seat tag plates using their real thickness, not pick-envelope depth. Close-up rendering and contact regressions verified; saved-project verification remains OTP-blocked below.
- [x] Implement automatic attachment surface snapping, shared pole transforms, height adaptation and conductor/export/clearance alignment; unit regressions and isolated designer rotation/height/mobile checks passed without runtime errors.
- [ ] Verify attachment locking in a saved project after company OTP sign-in; minted session remains rejected by the OTP gate. Real-device smoothness needs preview checking.
- [x] Upgrade fuse, arrester, regulator, riser and tag models, transformer/streetlight details and all palette glyphs; shared physical materials, measured-envelope priority and editable asset text verified with 17 passing tests and isolated desktop/mobile rendering. Existing guy/ground-wire geometry retained; no manufacturer-certified dimensions or real-device frame rate claimed. Saved-project access remains company-OTP-blocked.
- [x] Apply reference ground-base compass with 5° interaction and cached weathered timber finishes; 29 regression tests passed, isolated desktop/mobile rendering, cardinal controls, ring drag and shared texture caching verified. Saved-project verification remains company-OTP-blocked; real-device rendering speed is unverified.
- [x] Add customizable selection boxes and CAD appearance controls, double-click pole focus, per-pole compasses, automatic embedment, synchronized sheet labels, and a dedicated spool palette option; 30 regression tests and isolated real-designer desktop/mobile workflows passed. Saved-project verification remains OTP-blocked; no identifiable spool reference was attached, so the existing catalog envelope and an original schematic profile are used pending reference confirmation.
- [x] Apply the POLE X PRO three-division compass identity and premium engineering design system across authentication, shell, dashboard, shared panels and CAD workspace; 28 regression tests and isolated desktop/mobile/theme/interaction checks passed (live signed-in verification remains covered by the OTP blocker below)
- [x] Redesign Create Pole with Dockview tabs, floating panels, saved layouts, Focus Mode, reset, compact ribbon, mobile controls and existing themes; 42 regression tests passed and isolated layout interactions verified.
- [ ] Verify redesigned workspace with a saved project through company OTP; blocked because the requesting user's minted test session is rejected by the existing OTP gate.
- [x] Fix the blank Plan & Profile warning: keep coordinate-valid plan poles visible, report missing data, and block ambiguous profile chainage; 17 tests and ten-pole sheet rendering verified
- [x] Replace fixed design-ground slab with per-base patches and connected slope ribbons for all poles; keep LiDAR gaps untouched
- [x] Fix shared plan XY scale and connectivity-based profile chainage; preserve pole positions and connections
- [x] Add ten-pole regression coverage (25 tests passed); visually verify the real sheet renderer with an isolated ten-pole example
- [ ] Verify the user's saved ten-pole project and real ground in 3D; blocked because available test session does not satisfy company OTP verification and no project/LiDAR file was attached
- [x] Allow both company email domains throughout sign-in, session checks and database access
- [x] Replace sign-in UI with company-email OTP; protect pages, global server functions, LiDAR API and existing RLS tables (signed-out denial and four rule tests verified)
- [ ] Hosted Auth settings: user must set Email OTP length to 6 and Email OTP expiration to 300 seconds; confirm email code template delivery after sender-domain setup
- [ ] Verify a real company inbox OTP through sign-in and data access; blocked until hosted email settings/setup are complete (password tokens are denied app/data access, but hosted password-grant disablement is unavailable through current tools)
- [ ] Verify an accessible LAPP product datasheet before adding manufacturer-specific dimensions
- [ ] Make pole → cross-arm → insulator → conductor mounting continuous, validated, and regression-tested across manual, automatic, and imported configurations

## Completed
- [x] Add sourced Hubbell and K-Line insulator selections with original parametric profiles, bolt-pivot endpoints and explicit missing-diameter warning; 12 regression tests and browser selection verified
- [x] KMZ/KML import that rebuilds poles, cross-arms, insulators, equipment and wires as editable objects
- [x] Fix Plan & Profile background-map rendering for small project extents
- [x] Match the Plan & Profile sheet to the uploaded MCCARTY engineering drawing
- [x] Connect Google Maps Platform in the new workspace
- [x] Update NESC 2017 clearance standards and remove false-PASS profile fallbacks
- [x] Integrate live Plan & Profile into the existing 3D / 2D / Profile workspace with synchronized project-data PDF export
- [x] Add editable Plan & Profile drawing configuration, persistence, map controls, synchronization, undo/redo, and config-driven PDF export

## OCalc Pro compatibility
- [x] Lossless PPLX XML parser/serializer (src/lib/ocalc/xml.ts, pplx-dom.ts)
- [x] PPLX importer mapped onto existing PoleState/Span model with node links
- [x] PPLX exporter writing edits back into the original document
- [x] MasterCatalog resolver + server-side chunked ingestion (ocalc_catalog_* tables)
- [x] Round-trip tests (src/lib/ocalc/__tests__/roundtrip.test.ts)
- [x] Catalog upload UI (pole designer → Catalog) + MasterCatalog.pplc indexed (13,276 items)
- Pole structural design + NESC checks panel (done)
- [x] AI Smart Auto-Resolve (client library > standard > cited web sources, validated)

- [x] Combine Home, Structure and Output ribbon tabs into one "File" tab

- [x] Universal engineering catalog matching (import, strict technical matching, manual mapping, duplicates, reuse)
- [ ] Survey point (.xyz) exchange — waiting on placement choice

## Design terrain integration
- [x] Enhance existing GIS & LiDAR controls with worker-built indexed TIN/contours, shared ground queries and span samples, workspace-owned exact CRS matching, existing 3D/plan/profile overlays, preliminary Terrarium tile acquisition and source-coordinate TIN DXF; no new page or tab.
- [x] Verify terrain/profile/snap regressions and isolated real-control CSV import → worker TIN → synchronized layers/CRS → DXF at 1280px and 390px; saved-company access redirects to OTP. Profile elevation axes include sampled hill elevations rather than only pole tops.
- [x] Fix WKT/State Plane CRS registration across clearance Web Workers (including NAD83(2011) USGS `COMPD_CS`/`EPSG:6343` and `EPSG:32140`), post-build vertical anchor origin sync, manual-alignment override persistence, Web DEM cleanup and zoom-14 corridor resolution, cloud project CRS save/restore, human-readable Source CRS/vertical datum labels, and TerrainControls input/layer toggles.
- [ ] Verify live browser sign-in through `/auth` and authenticated `fetchTerrainTile` server calls in a saved company project; blocked because `lovable auth-session --json --self` does not produce a company email OTP (`amr: [{ method: "otp" }]`) token required by `hasCompanyOtpClaims` and `company_otp_access()`.
- [ ] Additional uploaded-spec phases: automatic USGS DEM/Copernicus fallback, persistent tile cache, survey-priority merging/benchmark offsets, lateral blowout profiles and cross-view station drag/hover; require source-specific datum/accuracy verification before final engineering use. Existing USGS LiDAR download remains available.

## Guy & Anchor size synchronization
- [x] Verify NESC scope and source available strand/rod sizes without inventing ratings.
- [x] Synchronize size edits, all models, engineering, project persistence and PDF/export dimensions.
- [x] Run regression tests (177 passing).
- [ ] Check the real saved Design View workflow after a company OTP sign-in is available.
