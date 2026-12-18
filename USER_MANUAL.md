# AI Smart Pole Engineering — User Manual

**Application:** PoleWise AI / Poleshight AI, displayed in the workspace as **AI Smart Pole Engineering**  
**Website:** https://polewise-ai.lovable.app  
**Edition:** Current-application guide, reviewed 21 October 2026  
**Audience:** Utility designers, engineers, survey reviewers, and project coordinators

---

## Contents

1. [About the application](#1-about-the-application)
2. [Sign in and move around the workspace](#2-sign-in-and-move-around-the-workspace)
3. [Dashboard](#3-dashboard)
4. [Projects and project workspaces](#4-projects-and-project-workspaces)
5. [Create Pole: the Pole Designer](#5-create-pole-the-pole-designer)
6. [Create poles manually, from drawings, or from photographs](#6-create-poles-manually-from-drawings-or-from-photographs)
7. [Configure poles, attachments, and insulators](#7-configure-poles-attachments-and-insulators)
8. [Connect poles and edit conductors](#8-connect-poles-and-edit-conductors)
9. [Import files and utility networks](#9-import-files-and-utility-networks)
10. [Load cases, sag, and NESC analysis](#10-load-cases-sag-and-nesc-analysis)
11. [Clearance measurements](#11-clearance-measurements)
12. [LiDAR and ground elevation](#12-lidar-and-ground-elevation)
13. [Street View](#13-street-view)
14. [Plan & Profile and exports](#14-plan--profile-and-exports)
15. [Save, reopen, and back up designs](#15-save-reopen-and-back-up-designs)
16. [Inventory, Photo Analysis, Measurements, and Equipment Tags](#16-inventory-photo-analysis-measurements-and-equipment-tags)
17. [GIS Map](#17-gis-map)
18. [Reports and Notifications](#18-reports-and-notifications)
19. [Extensions and project sharing](#19-extensions-and-project-sharing)
20. [Engineering Library](#20-engineering-library)
21. [Settings, Help, Profile, and sign out](#21-settings-help-profile-and-sign-out)
22. [Troubleshooting](#22-troubleshooting)
23. [Glossary](#23-glossary)
24. [Coverage and verification limits](#24-coverage-and-verification-limits)

---

## 1. About the application

The application provides a workspace for utility pole designs. Its main working tool is the **Pole Designer**, where you can create poles, add hardware, connect conductors, inspect loading and clearance results, load point clouds, prepare drawings, and export designs.

Project organisation, file storage, an Engineering Library, and an Extension Manager support this work. Some navigation destinations are currently unfinished; their visible descriptions are not instructions for working features. Those areas are identified throughout this manual.

### Before you begin

- Use a current browser with internet access. A desktop browser with a mouse is the most practical choice for detailed 3D work.
- Sign in for account-backed projects and library files.
- Keep your original drawings, survey files, and manufacturer datasheets. Upload only material you own or are permitted to use.
- Know the units, horizontal coordinate system, and vertical reference of your survey data before using it for engineering decisions.
- Have verified pole lengths, embedment, equipment dimensions, conductor properties, and loading criteria available.
- Allow location access only when you want the application to use your current location.
- Local file saving and persistent LiDAR storage depend on browser support. Save independent copies to your computer.

> **Engineering responsibility:** Automated extraction, standard component placement, classification confidence, and PASS labels do not certify a construction design or survey. Check source values, units, geometry, loads, and applicable standards before relying on results. Do not treat an undetected or default value as a value measured from your drawing.

### Suggested first-project journey

1. Sign in.
2. Open **Projects**, create a project, and open its workspace.
3. Choose **Pole Designer**.
4. Create or import poles and verify their coordinates, length, and embedment.
5. Add and check hardware; connect the required conductors.
6. Load verified cable and loading-criteria data if needed.
7. Load LiDAR, confirm coordinate matching, and preview and apply ground alignment.
8. Review sag, loading, and clearance results.
9. Re-run analysis before exporting reports.
10. Check the save status and keep a local `.psi` backup.

## 2. Sign in and move around the workspace

### Sign in with email

1. Open the application website.
2. Enter **Email** and **Password**.
3. Click **Sign in**.
4. After successful sign-in, the Dashboard opens.

Both fields are required. The form requires a password of at least six characters and checks email formatting. If sign-in fails, read the notification and correct the details or retry when connectivity is restored.

### Create an account

1. On the sign-in screen, click **Create an account**.
2. Enter **Full name**, **Email**, and **Password**.
3. Click **Create account**.
4. Follow any email-verification instructions returned by the service. The current screen reports **Account created. Check your email to verify.**
5. Return to **Sign in** when ready.

The form is implemented, but live signup policy, email delivery, and Google sign-in completion were not tested for this manual. No password-reset button is currently provided.

### Google sign-in

Click **Continue with Google**, complete Google's prompts, and return to the application. If it fails, read the error; the provider and permitted website settings must be working for this option to succeed.

### Navigation

On a large screen, use the left sidebar:

**Dashboard → Projects → Create Pole → Pole Inventory → Photo Analysis → Measurements → Equipment Tags → GIS Map → Reports → Notifications → Extensions → Engineering Library → Settings → Help**.

The separate **Projects** section below these links lists your projects. The plus icon beside its heading also opens **Create project**.

- **Collapse** reduces the sidebar to icons. Hover over an icon to see its label.
- **Expand sidebar** restores the labels.
- The bell at the top opens **Notifications**.
- On smaller screens, the menu icon opens the navigation drawer. The bottom navigation provides **Dashboard**, **Projects**, **Capture**, **Map**, and **Profile**.
- **Back to home** on the sign-in screen returns to the entry address; it redirects according to your sign-in status.

The desktop sidebar does not include a Profile link. If necessary, open `/profile` at the same application website.

## 3. Dashboard

**Access:** Click **Dashboard**.

The **Field operations dashboard** displays **Active Projects**, **Poles Tracked**, **Photos**, and **Pending AI Review**, along with recent projects.

1. Review the counts and recent-project list.
2. Click **New project** or **View all** to go to **Projects**.
3. Use a quick-action link to open its named destination.

The quick actions are navigation shortcuts, not immediate capture or analysis actions. Several destination screens are unfinished.

**Important:** Dashboard pole/photo totals are not a count of every object in the Pole Designer. Designer assemblies and stored field records are different collections. A zero dashboard count does not prove your saved design is empty. The **Active Projects** card currently counts accessible project records rather than filtering only an active status.

## 4. Projects and project workspaces

### Create a project

1. Open **Projects**.
2. Click **Create project**.
3. Enter **Project name**.
4. Optionally enter **Description** and choose **Colour** and **Icon**.
5. Click **Create**.

The project workspace opens after creation from the Projects page. Creation from the sidebar plus adds the project to the list; open it there afterward.

A blank name is rejected. If a duplicate name is rejected, choose another name. **Cancel** closes the dialog without creating a project.

### Find and open a project

1. Enter part of its name or description in **Search projects…**.
2. Click the matching project card.
3. In its workspace, choose **Pole Designer**, **Pole Inventory**, **GIS Map**, or **Reports**.

Opening a project workspace makes that project the remembered design destination in this browser. Open the intended project before editing or loading a design.

### Rename or edit

- On **Projects**, hover over a card and click its pencil icon, **Edit / rename**. Update the fields and click **Save changes**.
- In a project workspace, edit **Project name** or **Project description** directly. Changes save after a short pause. Wait for **Saved**; a blank name is not saved.
- The **Details** area shows the project identifier and creation/update dates.

### Delete

1. Back up any needed design first.
2. Use the trash icon on a project card or **Delete** in its workspace.
3. Read the permanent-deletion warning.
4. Click **Delete project**, or **Cancel** to keep it.

There is no project-deletion undo. Do not assume deletion also removes every separately stored library file or browser-stored LiDAR file.

## 5. Create Pole: the Pole Designer

**Access:** Open a project and choose **Pole Designer**, or click **Create Pole** in the sidebar.

### Where to look

| Area | Main purpose |
|---|---|
| Top toolbar | Create, save, change view, analyse, import, and export |
| Left panel | Pole list, selected pole settings, coordinates, attachment palette, and map |
| Centre | 3D model or selected drawing view; floating tools |
| Right panel | Loading and analysis results; attachment/span properties |

Scroll within panels to reach lower controls. Use **Hide left panel / Show left panel** and **Hide right panel / Show right panel** to give the drawing more space. If a floating window covers the model, move or close that window. **Point Clouds** restores the point-cloud panel.

### Views

- **3D:** inspect poles, hardware, and sagged conductors.
- **2D:** select **Plan** or **Elevation**. **Map ON / Map OFF** controls the map background.
- **Plan & Profile:** prepare the plan/profile sheet described in Section 14.

**Create Tower** currently uses pole authoring with a tower-mode notice. It is not a complete separate lattice-tower editor.

### Navigate the 3D model

- Left-drag rotates the view.
- Right-drag pans.
- Scroll zooms.
- Camera controls have hover labels; use these to identify compact icon buttons.

| Camera action | What it does |
|---|---|
| **Fit to Screen** | Frames the current design and loaded data |
| **Fit All Poles** | Frames design poles |
| **Fit Ground Elevation** | Frames loaded cloud bounds, not only ground-class points |
| **Focus Selected Pole / Fit Selected Poles** | Focuses the active pole or frames selected poles |
| **Fit Full Pole (base to top)** | Frames the full selected pole |
| **Previous Pole / Next Pole** | Steps through the design pole list |
| **Pole list** | Opens search and focus choices |
| **Zoom In / Zoom Out / Reset View** | Adjusts or resets the camera |
| **Top View / Front View / Side View / 3D Orbit Mode** | Selects a viewing direction |

In **Pole list**, use **Search poles…**, choose **Focus pole** or **Focus base**, and click a row. **Fit visible clouds only** excludes hidden datasets, but does not fit tightly to an isolated classification.

Camera actions do not change pole coordinates. Data additions and coordinate matching can automatically reframe the view.

### Select and undo

Click a pole name to make it active. Use pole checkboxes for a multi-pole selection. Click an attachment in the model or its attachment list to edit that object.

**Undo** and **Redo** cover design geometry, including poles, spans, and captured plan features. They are not a universal undo for saves, project deletion, library changes, analysis settings, or every external file operation.

## 6. Create poles manually, from drawings, or from photographs

### Manual distribution pole

1. Click **Create Pole** in the designer toolbar, or **Add** in the pole list.
2. Select **Distribution** in **Choose a pole family**.
3. Choose **Manual configuration**.
4. Select the available distribution/unit options if you intend to use a unit.
5. Choose **Wood**, **Concrete**, **Steel**, or **Iron**.
6. Enter **Y — Latitude** and **X — Longitude**, or choose **Use my current location**.
7. Click **Place pole**, or the displayed multi-pole placement button.

**Skip coords** permits a pole without GPS. **Cancel** creates nothing; **← Change family** returns to the family choice. Latitude must be between −90 and +90; longitude between −180 and +180. Check possible swapped-coordinate warnings.

For unit-driven placement, review **Poles to place**, **Span (ft)**, and **Bearing (°)**. **Learn from reference PDF** can extract placement rules for a selected unit; review the notes before accepting the result. Learned unit settings remain in this browser, not in the ordinary cloud design backup.

### Automatic distribution framing

Enable **Frame this pole automatically (phase configuration & dead-end)** and set **Phases**, **Dead-end**, **Neutral**, **Crossarm length (ft, blank = standard)**, and **Phase spacing (in, blank = standard)**.

Blank framing dimensions can use standard defaults; this is not measured drawing data. Inspect the generated crossarms and every insulator afterward. Automatic framing takes priority over the unit's multi-pole placement flow; do not assume both operations will be combined.

### Create from a PDF drawing

1. Choose **Create Pole → Distribution → Upload PDF**.
2. Use **Choose a PDF drawing**.
3. Wait for extraction and open **Review extracted design**.
4. Compare material, pole length, class, setting depth, phase arrangement, neutral, crossarm length, spacing, and insulator type with the actual drawing.
5. Read provenance, confidence, and undetected-field notices.
6. Correct or supply verified missing values before clicking **Generate pole / Generate … poles**.

> **PDF limitation:** The current review can display defaults for undetected fields, and generation is not blocked until every unknown is resolved. The PDF remains your reference, but not every displayed number necessarily came from it. Never accept a default as an extracted fact.

### Transmission generator

1. Select **Transmission** in the family chooser.
2. Choose a template/manual starting point in **Transmission Pole Generator**.
3. Review structure height, base width, foundation height, pole type, voltage, and circuit count.
4. Set crossarm length, top-arm elevation above ground, arm spacing, and insulator type/length.
5. Set conductors per phase, bundle spacing, conductor size, shield wire, and OPGW choices.
6. Review **Preview** and complete the generator's placement action.

Saved templates offer **Load**; **Save to library** retains a template. Generated assemblies are editable starting points, not construction-certified designs.

### New pole from a photograph

1. Click **Upload Photo** in the designer, not the separate Capture screen.
2. Enter **Pole Number**, choose **Height (ft)** and **Material**, and enter coordinates if known.
3. Click **Click to upload photo** and select an image.
4. Check the preview; remove it with the X if it is wrong.
5. Click **Create pole**.
6. Review the new pole and wait for any **AI vision refined** notification.

The pole starts with standard, approximate attachment placement. Successful background image analysis can replace attachments and change estimated height, material, or class. If analysis fails, the initial approximate arrangement can remain without a visible failure notice. Check the result against the image and field measurements.

**Coordinate caution:** Despite the photo dialog's Easting/Northing hints, this creation flow treats X as longitude and Y as latitude. Do not enter projected survey coordinates there. Blank, invalid, or zero photo coordinates can become missing coordinates; use the normal location fields to correct them. Original photo references are not a guaranteed part of the ordinary project backup.

## 7. Configure poles, attachments, and insulators

### Pole dimensions and position

1. Click a pole name in **Poles**.
2. In **Configure …**, set **Pole Type**, **Label**, **Height (ft)**, **Class**, **Species** for wood, and **Embed (ft)**.
3. Check read-only **Above Ground**.
4. To change layout position, enter **Pole X location (ft)** and **Pole Y location (ft)**, then click **Apply position**.
5. For a real geographic position, enter **X (Longitude, °)** and **Y (Latitude, °)** under **Location & Elevation**.
6. Enter a verified **Ground Elev (ft)**, or use **Refresh** for Google terrain elevation when GPS is available.

The height selector offers specific pole sizes, not every possible length. **Recommended Embed** is advisory; it does not replace your entered embedment.

| Term | Meaning |
|---|---|
| **Height (ft)** | Total pole length, including the embedded portion |
| **Embed (ft)** | Depth below the ground |
| **Above Ground** | Total length minus embedment |
| **Ground Elev (ft)** | Absolute elevation of the pole base at ground level |
| **Top Elev (ft)** | Ground elevation plus above-ground height |

Do not subtract embedment again from **Above Ground**. Moving a pole to different ground does not change its total length or embedment.

Poles move independently through exact coordinate entry; free mouse-dragging of design poles is disabled. A GPS pole's layout follows its geographic position, so edit latitude/longitude when moving it geographically. Check coordinates after an edit.

**User & Export Coordinate System** controls projected-coordinate previews and relevant exports. It does not reinterpret longitude/latitude as projected coordinates. A pole needs GPS for a projected preview.

**Source-label caution:** The current **Elev Source** display can call a non-Google elevation “Manual,” even when point-cloud alignment supplied it. Use the alignment preview and point-cloud notes, not that label alone, to confirm the source.

### Multi-pole attributes

1. Select checkboxes, or use **All poles**, **All Wood**, **All Concrete**, **All Steel**, or **All Iron**.
2. Open **Attributes** or **Attribute table**.
3. Use **Search all fields…** or field/operator filters.
4. Choose **Select filtered**, **Deselect filtered**, or **Clear selection** as needed.
5. In **Bulk field update**, tick only the fields to change and enter their new values.
6. Click **Apply to selected** and inspect affected poles.

Bulk fields include label, type, height, class, species, embedment, latitude, longitude, elevation, and heading. Blank or nonnumeric numeric values are skipped. This table does not enforce all new-pole validation rules; independently verify ranges and units.

### Attachments

Click or drag from **Attachment Palette**:

**Cross Arm, Transformer, Insulator, Lightning Arrester, Fuse Cutout, Voltage Regulator, Street Light, Guy Assembly, Conductor, Ground Wire, Riser, Pole Tag, Bolt**.

1. Select the intended pole before adding hardware.
2. Select an attachment in the model or its floating attachment list.
3. Edit its **Properties**. Common fields include **Height below Pole Top (ft)**, **Rotation°**, **Tilt°**, and **Mount°**.
4. Inspect the physical location in 3D and the conductor endpoint before connecting wires.

**Clear attachments on …** removes all attachments from the active pole. Save first if you need a backup.

### Crossarms and individually selected insulators

Crossarm settings include **Crossarm Type**, **Size (ft)**, **Mount Side**, **Material**, **Insulator Slots / Insulator Qty**, **Thickness (in)**, **Phase Spacing (in)**, and **Insulators follow crossarm rotation**.

For each insulator:

1. Select that insulator, not just its crossarm.
2. Choose its **Type**, **Phase**, **Assembly Unit**, and **Mount**.
3. For a crossarm mounting, select **Crossarm** and **Slot**.
4. Set **Horizontal distance from pole midpoint (ft)**; use **reset to slot** to return to the slot position.
5. Check **Follow crossarm rotation**, **Side**, rotation, tilt, and mounting angle.
6. Review material, voltage, dimensions, sheds, strength, and condition/status.
7. Inspect the bolt/mounting point and connected wire after changes.

**Transmission Dead End Insulator** and **Distribution Dead End Insulator** are separate choices. Changing Type or Assembly Unit clears the previous manufacturer/library association and applies the newly chosen defaults. Recheck dimensions afterward.

### Library parts and other equipment

Use **Library part** for supported attachments. The information area lists available dimensions, **Weight**, and **Source**. **Datasheet required** means the value is missing, not zero. An insulator with missing required envelope dimensions may not display its body until verified dimensions are supplied.

**— Custom / not from library —** removes the association; it is not a full reset. A published envelope is not a guarantee of exact contour or fittings.

Transformer fields include **KVA Rating**, **Mount Side**, **Bushings**, primary/secondary voltage, and weight. **Guy Assembly** combines wire, rod, and anchor; review lead length, guy angle, direction, offset, anchor choices, and tension.

## 8. Connect poles and edit conductors

### Add an inter-pole span

1. Create two poles and suitable connection endpoints on each.
2. Use **Add inter-pole span**, or **2D → Plan → Add Span (click 2 poles)**.
3. Select the poles/endpoints requested by the tool.
4. Select the resulting span and review **Conductor / Span**.
5. Confirm **From pole**, **To pole**, **From endpoint**, **To endpoint**, conductor type/size, sag, tension, and colour.

A conductor attachment on one pole is not the same as an inter-pole span. Attachment properties can have an optional destination representing an open span.

### Quick Wire and Auto Fix

- **Quick Wire** requires at least two poles, connects adjacent poles sorted by layout X, matches endpoint phases, and skips existing connections. This is not a route-following design operation; check every new connection.
- **Auto Fix…** opens **Select Start Pole → Select End Pole → What would you like to Auto Fix? → Confirm**. Use **Back / Next**, review **New / Updated / Preserved** counts, then **Apply Auto Fix**. Read re-anchoring warnings before accepting.

### Automatic versus manual sag

In **Conductor / Span**, **Auto sag (NESC catenary — recalculates on every change)** controls continuing recalculation. Enable it for automatic updates; disable it when manually entered sag must remain authoritative.

Automatic spans between two point-cloud-snapped poles use the inclined attachment distance based on those saved ground elevations. Check the sag note for **inclined (LiDAR ground)**. If either end is not snapped, the note can report **ground not from LiDAR**. Manual-sag spans are not automatically replaced by snapping.

Editing endpoints, conductor size, or span properties requires another geometry and clearance check. A valid connection does not itself mean adequate clearance.

### Crossings and 2D tools

Detected crossings can offer **Auto Fix Crossing**, **Swap Selected**, and **Ignore**. Shift-click two spans for **Swap Selected**; they must share the pole pair. **Ignore** clears the secondary selection rather than saving a permanent engineering acceptance.

The 2D Plan tools include **Select / Move**, **Add Pole**, **Add Span (click 2 poles)**, **Move Conductor (drag endpoints)**, **Rotate pole +15°**, **Delete**, **Capture Road**, **Capture Building**, and **Measure**. Use **Finish / Cancel** for captured features. Pole placement in this view directly creates a default pole; use the full creation dialog for family/unit/GPS choices. Do not assume **Select / Move** enables free pole dragging where the application requires exact coordinates.

## 9. Import files and utility networks

Back up the current design before importing. Some imports replace geometry; others append assets or add map overlays.

### General engineering import

1. Click **Import**.
2. In **Import engineering file**, use **Drop a file or click to browse**.
3. Wait for parsing.
4. Review **Format**, **Features**, **Source CRS**, **BBox**, **Layers**, and **Warnings**.
5. If needed, choose **Source coordinate system → Select CRS…** and **Retry import**.
6. Click **Import** when the interpretation is correct.
7. Inspect the result in the model and maps; save and reopen your design to check persistence.

Use **Cancel** during parsing, **Choose another**, **Retry import**, or **Close** as appropriate. The dialog displays only the first 30 warnings.

Accepted selections include PPLX, JSON, GeoJSON, KML, KMZ, GPX, DXF, DWG, SHP/ZIP, PFNG, and PDF. Acceptance by the chooser does not guarantee full editable reconstruction:

- Native design payloads can restore poles and spans.
- Recognised KML/KMZ networks can reconstruct pole assets and wires; generic geographic files may become overlays instead.
- PDF extraction requires source-by-source review.
- **DWG import is currently unavailable without conversion.** Convert to DXF outside the application and import the DXF.
- A saved import notification is not conclusive proof of a separately archived source dataset. Check the actual design save and retain the original file.

### OCalc catalog

1. Click **Catalog**.
2. Use **Select MasterCatalog.pplc**.
3. Wait for indexing and inspect **Indexed catalogs**.

The latest indexed catalog is used to resolve imported projects. Use the separate OCalc XML export when you need that format; the native round-trip PPLX choice is not OCalc XML.

### Utility network import — DXF & CSV

1. Click **Network Import**.
2. Follow **Files → Network type → Coordinate system → Routes & poles → CSV mapping → Validate**.
3. Load a **DXF / CAD drawing**, a **CSV pole schedule**, or both.
4. Select Proposed/Existing Distribution, Transmission, or Communication as appropriate.
5. Confirm **Source / project coordinate system**.
6. Choose **Automatic** or **Manual (choose layers)** for routes. Set **Endpoint snap tolerance (ft)** and the optional pole-at-every-vertex choice.
7. Map CSV columns to the offered fields, **Custom attribute**, or **Ignore**.
8. Read validation errors/warnings and use **Auto-fix** only for marked fixable items.
9. Click **Import … pole(s)** when allowed.

Check duplicate pole numbers/coordinates, disconnected routes, zero-length lines, missing CRS, missing required fields, and unplaceable rows. Normal route-import errors block completion. With no manual layers selected, all detected routes remain active.

**Limitations:** Route lines do not automatically become engineering conductor spans in this path. Network presets do not guarantee complete framing. Later **Network CSV / Network DXF** exports reflect the retained import model, not necessarily subsequent designer edits.

### Full pole-schedule automation

1. In **Network Import**, choose **Pole schedule (Excel / CSV) — full automation**.
2. Select an XLSX/XLS/CSV workbook containing the supported POLE, EQUIPMENT, GUY, and CONDUCTOR sections.
3. Review statistics, issues, **Poles to place**, and **Conductors to create**.
4. Under **Insulators detected**, review individual checkboxes or use **Select all / Deselect all**.
5. Click the displayed **Place … pole(s), … attachment(s), … insulator(s), … conductor(s)** action.

Deselecting an insulator also omits conductors ending on it. This workflow can import valid records despite errors in other records; verify partial-import counts and resolve omissions rather than assuming the whole workbook was imported.

## 10. Load cases, sag, and NESC analysis

### Select loading data

1. In **NESC 2023 Load Case**, choose **Loading criteria source**.
2. Select **Built-in NESC 2023 cases** or a previously loaded criteria-file case.
3. For built-in data, review **Light**, **Medium**, or **Heavy / High**.
4. Check **Area** and the active pole's location. Use **reset auto** if you want automatic district selection again.
5. Select a span to calculate its conductor; otherwise the panel's **Conductor** and **Span (ft)** are calculation-only inputs.

Location-based district choice is approximate. With no active-pole coordinates, the current panel can assume Medium. Verify the correct district rather than relying on that assumption.

Custom criteria are loaded in **Engineering Library → Loading criteria**. Missing radial ice, wind, temperature, or K constant prevents that custom calculation; supply verified values rather than filling unknowns with guesses.

### Temperature, sag, and final values

1. Review loaded temperature, final-sag temperature, and stringing reference.
2. Use **switch to manual / switch to auto** for temperature or sag.
3. Enter **Max operating temperature (°F, optional)** only when known.
4. If manual sag is selected, enter finite **Manual sag (ft)** of zero or greater.
5. Review **Design tension limit (% RTS, Rule 261H ≤ 60)**.
6. Read loading, tension, sag, and warning results.
7. Click **Apply to selected span** to write the governing sag and horizontal tension.

If the button says **Select a span to apply**, choose a span first. Continuing span auto-sag can recalculate values later; turn it off if your manual value must be retained.

**Tension caution:** The numeric control allows entries beyond the ≤60 label. The permitted input range is not proof of compliance. Review the practice-limit warnings and applicable engineering requirements.

### Run analysis

1. Select the intended pole.
2. Set **Load Case**, **NESC District**, **Construction Grade**, and **Soil Class**.
3. Click **Run NESC 2023** or **Run analysis**.
4. Read **NESC 2023 Analysis**, individual findings, warnings, and **Fix:** recommendations.
5. Make verified changes, then click **Re-run**.

| Result | Interpretation |
|---|---|
| **PASS** | The implemented check passes for its current inputs |
| **FAIL** | A checked requirement is not met |
| **NEEDS REVIEW** | Compliance is undetermined; not a pass |

**Auto-Fix** on analysis findings is separate from the toolbar's connection wizard. Review any change it proposes or makes.

Additional concurrent/criteria tables use **GRN**, **YEL**, **RED**, and **REV**. Read the table's own notes, not just the colour.

**Analysis limitations:** Main analysis uses conductor attachments on the active pole rather than automatically treating every inter-pole span as an analysis input. Some criteria tables use fixed conductor properties/tension and zero line angle. Verify those assumptions. Results are preliminary, not a complete engineering certification.

## 11. Clearance measurements

### General model clearance tool

1. Click **Clearance**.
2. Under **1. Pick conductor / span**, select a conductor.
3. Choose **2. Clearance type**.
4. Supply the required ground surface, second conductor, pole, attachment, or target point.
5. For a point, enter **X**, **Y (elev)**, and **Z** in the tool's model-coordinate convention.
6. For a custom check, set **Required (ft)** and **Note**.
7. Review **Live measurement** and **Auto-computed clearances**.
8. Export through **CSV / Excel** or **PDF Report**.

Ground choices include **Road / Truck**, **Residential Drive**, **Pedestrian**, **Fields**, **Railroad**, **Water (no sail)**, and **Oversize Vehicle**. Choose the actual use below the wire; the category is an input, not an automatic recognition result.

### Point-cloud ground clearance

Use the **Ground clearance** section of **Point Clouds & Ground Elevation** after coordinate matching:

1. Choose the surface category.
2. Set **Warn margin ft**, optional **Min. if no NESC ft**, and **Search radius**.
3. Review span **PASS / WARN / FAIL / REVIEW**, measured clearance, required clearance, station, ground spread, endpoint ground, and issues.
4. Use **CSV** to download `point-cloud-clearances.csv`.

Search radius is in **cloud units**, not necessarily metres. Design-wire-to-terrain results and measured cloud cable-point comparisons are different outputs. Failed/missing coordinate matching holds results; gaps or unknown required criteria require review, not an invented pass.

## 12. LiDAR and ground elevation

**Access:** In the designer, click **Point Clouds** to show **Point Clouds & Ground Elevation**.

### Add local files

1. Choose **Mixed (use file classes)**, **Ground points**, **Pole points**, or **Cable points**.
2. For a text file, optionally enter **X,Y,Z[,class] column numbers** using one-based positions, such as `1,2,3,4`.
3. Click **Add point cloud** and choose LAS, LAZ, XYZ, TXT, CSV, or PTS files.
4. Watch import progress and review errors/warnings.
5. Inspect file type, point count, units, Z range, classifications, and CRS information.

Invalid text column choices can fall back to automatic detection; verify the imported coordinates. Text files need at least one valid X/Y/Z row. Large datasets can be sampled to eight million retained points per dataset; analysis and detection operate on retained points.

Dataset **Hide / Show** affects visibility. **Replace** selects another file. **Remove from viewer (your file is not deleted)** unloads it. The original-file download is unchanged source data, not your edited classifications.

Local uploads are held in the current viewer's memory; they are not automatically added to the persistent downloaded-file store. Reloading can require importing them again.

### Download public USGS LiDAR

1. Click **Download Point Cloud from Internet**.
2. Select **Project area (GPS poles)** and set **Buffer m**, or **Coordinates** and enter **Latitude**, **Longitude**, and **Radius m**.
3. Click **Search**.
4. Inspect the coverage display and tile list.
5. Select a tile and review its metadata, source, and size.
6. Click **Download & add to project**.
7. Wait through transfer, verification, storage, and import—not merely the end of the byte transfer.

The connected source is **USGS 3D Elevation Program**, for the United States. OpenTopography and other providers are not connected. No result means this search did not find a supported tile, not that no LiDAR exists anywhere.

Project-area search needs GPS poles. Coordinate search needs valid latitude/longitude. This is a supported-USGS-file browser, not an arbitrary download-address tool.

### Progress and recovery

Monitor transferred bytes, known total/remaining size, speed, ETA, status, and stage progress. Unknown totals do not have a reliable percentage/ETA.

Use available **pause/resume**, **cancel**, **retry**, and **dismiss** controls. A download can automatically retry transient failures; resumability depends on the source. **Verifying file…**, **Saving to storage…**, and **Importing into project…** can continue after all bytes arrive. **Completed** is distinct from transfer completion.

### Downloaded LiDAR Files

Downloaded originals are saved in browser storage on this device, grouped by project where supported.

| Action | Result |
|---|---|
| **Load into Viewer** | Loads the stored original |
| **Unload from Viewer** | Keeps the file but removes its active points and auto-reload preference |
| **Reload** | Imports the original again |
| **Resume Download / Retry Download** | Attempts recovery |
| **Verify File** | Checks presence, LAS header signature, and expected size when known |
| **Copy File Path** | Copies a browser-storage path, not an ordinary computer-folder location |
| **Save copy to computer…** | Creates an independent external copy |
| **Remove from Project** | Detaches the project association, not the stored bytes |
| **Add to this project** | Associates a file with the active project |
| **Delete Stored File** | Permanently deletes the stored original after confirmation |

Entries can report **Partial download**, **File missing**, verification failure, or processing failure. Missing files stay flagged. **Verified** does not mean checksum-verified, fully validated point records, or survey-certified.

Browser storage is not shared across devices, browsers, or different website addresses. Storage pressure can evict files. Without persistent-file support, downloads may last only until the page closes. Keep external backups. Stored originals do not preserve in-memory classification or reviewed-pole edits.

### Match coordinates

1. Inspect **Coordinate matching** and the file's CRS.
2. If necessary, enter **Cloud CRS, e.g. EPSG:2229 or WKT**.
3. Click **Match coordinates**.
4. Review **ALIGNED**, **WARNING**, **FAILED**, or **NEEDS INPUT** and the detailed method/units/datum/bounds report.
5. Use **Check against a control point** with known **Lat**, **Lng**, and **Ground elev**.
6. Compare the cloud ground result with that control.

Known coordinates are reprojected into the design frame; visual closeness is not the only test. The control display compares elevation; it is not a complete horizontal survey adjustment. **ALIGNED** indicates the implemented transform is usable, not independently proven survey accuracy.

For truly unknown local coordinates, use **Clear coordinate match (use manual placement)** and set cloud X/Y/Z at the design origin and **Rotation**. Manual rotation/offset is not a substitute for a known CRS.

### Ground Elevation and vertical references

1. Set **Ground Elevation ON / OFF** as needed.
2. Review ground-point count, coverage, grid, Z range, spread, and warnings.
3. Select **Cloud units**: metres, feet, or US survey feet.
4. Leave **Grid** blank for automatic sizing, or enter a value in cloud units.
5. Click **Recalculate** when needed.
6. Use **Show background ground surface box (display only; clearances unchanged)**, opacity, and colour choices for display.

Gaps remain unavailable; the application does not invent terrain across them. Cell spread describes variability, not a measured accuracy guarantee. Hiding classes or the surface box does not remove their source points from analysis.

Changing a datum label does not convert elevations. The supported datum-comparison conversion is **NAVD88 ↔ NAD83 ellipsoid using NOAA NGS GEOID18**. Unsupported/unknown references are reported. The comparison handles at most the first 50 GPS poles. Google elevations are identified as EGM96 and should not be silently treated as NAVD88.

### Snap Poles to Ground

1. Load real ground-containing LiDAR and confirm units, coordinate matching, coverage, and vertical reference.
2. Choose **All poles** or **Selected poles**.
3. Normally leave **Include WARNING poles** unchecked.
4. Click **Snap Poles to Ground** to open the preview.
5. For each pole, review **Original ft**, **Ground ft**, **ΔZ ft**, **Corrected ft**, **Spread**, **Status**, and notes.
6. Click **Apply Ground Alignment**, or **Cancel**.
7. Inspect each pole at its ground location, then its connected sag/clearance results.
8. Use **Undo Last Alignment** if the alignment is unsuitable.

| Preview status | Typical meaning |
|---|---|
| **READY** | Usable ground sample without the implemented warning conditions |
| **WARNING** | Manual placement, interpolation, or ground spread over the warning threshold |
| **SKIPPED** | Missing coverage/frame, invalid coordinates, or failed conversion |

Alignment writes absolute base elevations; repeated application does not accumulate offsets. It does not change X/Y, total pole length, embedment, or hardware identities. Wire attachment elevations follow the bases; automatic sag recalculates, while manual sag remains manual.

Existing base elevations are replaced with cloud ground; the preview is not proof that the previous and new datum are equivalent. Unnamed cloud ground can be stored as such. Independently resolve datum questions before applying WARNING rows.

**Automatic** reapplies when sampled ground/placement changes. **Undo Last Alignment** turns automatic alignment off and restores the latest in-memory snapshot; it is not a durable multi-step ground history.

An unsnapped pole may already appear provisionally on cloud ground. That visible base does not mean a verified elevation was saved. Use the snap preview and the saved result to confirm.

### Classifications and full feature names

1. Open **LiDAR Classifications** once data is available.
2. Choose **Colour by classification** or **Colour by elevation** and set point size.
3. Use **Show All**, **Hide All**, **Ground Only**, **Pole/Tower Related**, **Wire/Cable Related**, **Vegetation Only**, or **Buildings Only**.
4. Toggle class visibility, change **Class colour**, or click a class name to highlight it.
5. Double-click a name to rename it; press Enter or leave the field to commit.
6. Use **only** to isolate a class.
7. Expand **Classification legend** and use **Search code or name**.
8. Use **Load feature codes (.fea)** for names from your feature-code file.
9. Use **Save colours**, **Restore colours…**, **Reset**, or **Statistics JSON** as needed.

Names follow the available LAS-format mapping or loaded feature names. Unknown codes remain visible; do not guess their meaning. Presets select existing codes rather than inferring absent assets. Code 15 represents tower-related points, not guaranteed utility poles.

Visibility, colours, and names are display changes. **Use this code in analysis as…** is different: it changes interpretation as ground/pole/cable/vegetation/building/noise/other while retaining the numeric source codes.

Statistics describe retained points. The classification panel currently has no rendered LAS/CSV classification-export buttons; do not expect a download of edited LAS from that panel.

### Automatic classification

1. Review **Ground tol. m**, **Largest building m**, **Min building ht m**, and **Review below**.
2. Click **Classify** for a dataset, or **Re-run** after an earlier result.
3. Review class proportions, review count, missing-ground count, and mean confidence.
4. Enable **Highlight points needing review (magenta)**.
5. Use **Revert** to restore original classifications.

Classification runs in the browser using geometric rules. Confidence is a rule score, not measured accuracy. It estimates ground, vegetation, and buildings; possible linear objects can remain unclassified. Results do not rewrite stored originals and are not guaranteed to survive reload.

### Detect and review LiDAR poles

1. In **Pole detection**, set **Min height m**, **Max width m**, **Min continuity**, and **Min confidence**.
2. Click **Detect poles**.
3. Review candidates and rejected tree-like/wide/short/gappy shapes.
4. Select a candidate in the list or use **‹ Prev / Next ›**.
5. Inspect height, width, lean, points, confidence, and base coordinates.
6. Remove a false positive with **Not a pole — remove**.
7. For a missed pole, pick a point, set **radius m**, and use **Add pole at picked point**.
8. Use the pole-edit **Undo / Redo**, **Re-detect**, or **Clear** when appropriate.

A detected LiDAR pole is a point annotation, not automatically a design pole. Trees, posts, and corners can be false positives. Re-detection can replace reviewed annotations; results are not a durable inventory.

### Pole visualization and right-click actions

**Pole visualization** offers pole visibility, bounding boxes, elevation bounding box, design 3D model, name marker, components, focus/isolation, colour, point size, non-pole opacity, and density. **Reset pole view** restores defaults. Display density does not delete source points or rerun detection.

Right-click near a visible LiDAR point to open its context menu. A right-drag pans instead. Available actions include:

- **Add New Pole…** — opens design-pole creation at the picked location.
- **Edit Pole … / Remove Pole …** — operates on a nearby design pole.
- **Mark LiDAR pole here / Remove LiDAR pole …** — edits LiDAR annotations, not classifications.
- **Cancel**, Escape, or clicking outside closes the menu.

Read the picked coordinate/CRS header and candidate distances. Point-dependent actions are unavailable without a nearby real point. Design-pole removal and annotation removal are distinct operations.

## 13. Street View

**Access:** Click **Street View: OFF** to turn it on. Use **Street View: ON** to turn it off.

### Open imagery

1. Search **Address, road, place or lat,lng** and click **Go** or press Enter.
2. Alternatively select a GPS pole and use **Nearest panorama to the selected pole**.
3. Pan, zoom, and follow Google's panorama links.
4. Use **Full Screen / Exit Full Screen** to enlarge or restore the view.

The nearest-outdoor search uses a 100 m radius. **No Street View imagery within 100 m of this location** means this search found no suitable panorama. Check the location or try a nearby road.

Metadata can include imagery date, camera coordinates, heading/pitch/zoom, place, panorama identifier, links, and copyright. **not supplied by Google** means no date was supplied. There is no historical-date picker. Imagery date is not an inspection or construction date.

Google Maps/Street View must be configured for the actual website address. If Google blocks loading, ask the key owner to permit that address and check required services. Never share the private key in project notes or screenshots.

### Mark a real pole location

1. Click **Mark Pole Location**.
2. While **Marking — click the map** is active, click the pole's base on the mini-map, not the panorama camera location.
3. Review **Marked location** and its WGS84 coordinates.
4. Optionally set **LiDAR search tolerance (m)** and click **Find LiDAR point**.
5. Read candidate distance, dataset, X/Y/Z, and CRS.
6. Check **Use this LiDAR point for the pole (confirm it is the right spot)** only if correct.
7. Click **Confirm Marked Location**, then **Place Pole Here**.
8. Complete the normal new-pole dialog; canceling that dialog creates no pole.

**View in Street View**, **Cancel Placement**, and **Clear Marked Location** help revise the selection. Moving the mark clears the earlier match/confirmation.

A map-selected location is unverified. Without an accepted source, elevation is unavailable rather than measured. The nearest LiDAR point is not necessarily the intended pole or ground point; confirm it carefully.

### Capture an observed pole

1. Click **Capture Pole from Street View**.
2. Centre the observed pole.
3. Enter **Pole ID**, **Material**, **Inspection status**, and **Notes**.
4. Enter either **Estimated distance from camera to pole (m)** or surveyed/LiDAR latitude and longitude.
5. Click **Confirm & save pole**, or **Cancel**.

The estimate must be greater than zero and at most 200 m. Valid manual coordinates override the estimate. An estimated location is projected along the view heading and flagged estimated. Manually supplied coordinates are marked confirmed by the application, not independently surveyed.

Capture retains view metadata rather than an archived panorama photo. Save the design normally afterward.

### Design overlay

The overlay uses the shared network geometry also used by KMZ export. It can display poles, crossarms, insulators, supported equipment, and sagged conductors; clicking a rendered pole selects it.

Look for one of these notes:

- **Design overlay (KMZ geometry) · 3D model · terrain from Google elevation**
- **Design overlay (KMZ geometry) · flat drawing · flat ground assumed**

This is an application model drawn over imagery, not a model inserted into Google's photo. With Google elevation available, it uses camera/pole terrain differences; otherwise it falls back to a flat drawing. It assumes a 2.5 m camera height, uses simplified visible meshes, and does not correctly hide behind every real tree or building. Google display terrain does not save verified design elevations. The overlay is mainly for nearby geometry and can omit distant objects.

Real-panorama alignment was not verified for this manual; do not use the picture alone as survey measurement.

## 14. Plan & Profile and exports

### Prepare the sheet

1. Select **Plan & Profile** in the designer.
2. If the sheet asks for coherent coordinates and ground elevations, correct those design inputs first.
3. Use **Zoom In / Zoom Out / Fit**.
4. Open **Drawing Properties**.
5. Review Plan, Profile, Drawing, Text, and Legend settings.
6. Use **Layers** to choose what is visible.
7. Add annotations with **Add Text**; double-click editable labels and drag them to reposition.
8. Inspect the entire sheet before **Export PNG** or **Generate PDF**.

| Settings | Typical controls |
|---|---|
| **Plan** | Map type/background/opacity, height, gap, north rotation, labels, scale |
| **Profile** | Horizontal/vertical scale, ranges, station/elevation intervals, decimals, station format, label side |
| **Drawing** | Page preset, margins, text size, line thickness, grid |
| **Text** | Selected labels, callouts, and legend text |
| **Legend** | Visibility, title/items/symbols, sizing, position |

### Sheet dimensions

1. Turn on **Clearance Tool** in the sheet.
2. Click a profile conductor or ground line, then the second point.
3. Edit the dimension **Label**, **Text size**, **Arrow size**, or **Colour**.
4. Use **Reset label / Delete**, **Delete Dim**, or **Clear All Dims** as needed.

The sheet has its own **Undo / Redo** and **Reset Settings**. Drawing settings do not change source pole or wire geometry. Settings are kept separately in this browser per project; not every dimension or view selection is included in those saved settings. Keep exported sheets and source-design backups.

The old `/plan-profile` address redirects to the designer; it is not a separate editor.

### Export choices

Hover over **Export** to reveal the menu. Select the format matching your recipient's needs.

| Choice | Current result or limitation |
|---|---|
| **PPLX (native round-trip)** | Application-native design envelope, not OCalc XML |
| **OCalc Pro .pplx (XML …)** | Separate XML export; can retain imported source structure |
| **JSON (payload only)** | Design payload, not a complete project backup |
| **DXF (AutoCAD)** | CAD drawing export |
| **DWG (via DXF → AutoCAD)** | Produces DXF; save it as DWG in an external CAD tool |
| **DXF/DWG options…** | Output CRS, drawing units, symbol scale |
| **Network CSV (poles + routes)** | Retained imported network schedule/routes |
| **Network DXF (routes + poles)** | Retained imported network model |
| **SHP (Esri / QGIS)** | Shapefile bundle; needs georeferenced poles |
| **KMZ (Google Earth)** | Geographic network with export issue reporting |
| **KMZ Image Overlay… (georeferenced)** | Places an image within geographic bounds |
| **Preview NESC PDF (live)** | Embedded report preview |
| **NESC Pass/Fail PDF** | Analysis report download |
| **PLS Pole (.pol) — stub** | Not a working export |
| **PLS-CADD — stub** | Not a working export |
| **PoleForeman-compatible (.pfng) — stub** | Not a working export |

For **DXF / DWG export options**, check **DXF output CRS**, **Drawing units**, and **Global symbol scale**, then **Done**. Coordinate-accurate plan units derive from the CRS. Symbol scale changes symbols, not pole coordinates.

For **KMZ**, verify GPS and review skipped items or geometry issues/counts. Open the exported file in the receiving application and inspect the poles, hardware, and sagged conductors. A geographic export is not a full editable-project backup.

### Georeferenced image KMZ

1. Choose **KMZ Image Overlay… (georeferenced)**.
2. Select an image.
3. Set **Overlay name**, **Opacity**, **NORTH**, **SOUTH**, **EAST**, **WEST**, and **Rotation (° clockwise from North)**.
4. Use **Fit to project** and **Keep aspect** if appropriate.
5. Optionally choose **Include poles, cables & equipment in the same KMZ**.
6. Click **Generate KMZ** after confirming image/bounds.

### NESC PDF precautions

1. Select the pole intended for analysis.
2. Click **Re-run** after the latest edits.
3. Open **Preview NESC PDF (live)**.
4. Use **Regenerate report** and inspect every page.
5. Use **Download** or **Close**.

Existing findings can be reused. Do not assume export automatically refreshes them; a direct export started with empty findings may omit newly calculated results. Findings are active-pole results even when the report includes the wider design.

Some report metadata is fixed rather than project-entered, including engineer **PF2**, operating company **RUS**, district **Light**, and rule **250B**. Check these before issuing a report; this workflow does not provide fields to correct all of them.

## 15. Save, reopen, and back up designs

### Know where information is saved

| Information | Current storage scope |
|---|---|
| Project name/description | Account-backed project |
| Ordinary active-project design | Cloud design plus browser-local mirror |
| Scratch design without active project | This browser only |
| Engineering Library **Files** | Account-backed file storage |
| Custom parts/cables/pole tables/loading criteria | This browser |
| Installed extensions | This browser |
| Downloaded LiDAR originals | This device/browser/site, where supported |
| Current point arrays, classification and pole-detection edits | Current viewer memory |
| Drawing preferences | Separately saved in this browser |

Do not assume a cloud project is a complete archive of every imported resource and screen setting.

### Ordinary Save and autosave

Autosave waits approximately four seconds after changes. With an active project, it saves poles/attachments, spans, and captured plan features to the cloud and local mirror. Without one, it is local scratch storage.

1. Open the intended project before editing.
2. Watch **Unsaved changes**, **Saving…**, and **Saved …**.
3. Use the bordered session **Save** for an immediate ordinary snapshot.
4. If **Auto save failed — …** appears, preserve a local backup, restore connectivity, and retry.

**Auto save on (local)** is not cross-device saving. Browser-local quota problems are not always visibly reported. A filename or local save message is not proof of cloud success.

### Save As Cloud…

1. Click **Save As Cloud…**.
2. Enter **Project name** and optional **Description**, and choose a colour.
3. Click **Save to cloud**.
4. Confirm the new project becomes active and appears in your project list.

This creates a separate project with the current ordinary design. A partial-failure message can mean the project was created but its design failed to save; do not assume completion in that case.

### Local `.psi` projects

1. Click **Save As…** to choose a `.psi` destination or download a copy.
2. Use the prominent local-file **Save** to update the chosen file when the browser holds a writable file handle.
3. Use **Open Local File…** to choose a saved project.
4. Inspect restored geometry, mode, CRS, and district.
5. Save under a new cloud project if the opened file should remain separate from the previously active project.

Opening a local project replaces the current geometry and resets its undo history; it does not automatically create a new cloud project. In unsupported browsers, saving falls back to a download rather than repeatedly overwriting the same file.

Local files carry more information than ordinary autosave, but saved findings are not restored as current analysis results. Re-run analysis. Local/cloud backups do not include every transient import model, source catalog, image reference, drawing state, custom library, or LiDAR edit.

### Useful shortcuts

| Shortcut | Action |
|---|---|
| **Ctrl+S** | Ordinary save; also updates a local file if a live writable handle exists |
| **Ctrl+Shift+S** | Local Save As |
| **Ctrl+Alt+S** | Save As Cloud |
| **Ctrl+Z** | Design undo |
| **Ctrl+Y / Ctrl+Shift+Z** | Design redo |
| **F / P** | Fit to Screen / Fit All Poles |
| **.** | Focus active pole |
| **[ / ]** | Previous/next design pole |
| **+ / − / Home** | Zoom in/out/reset |
| **7 / 1 / 3 / 5** | Top/front/side/orbit view |

Camera shortcuts do not operate while typing in an input and ignore Ctrl/Meta/Alt combinations. Browser/operating-system shortcuts can interfere; toolbar actions remain the dependable alternative.

## 16. Inventory, Photo Analysis, Measurements, and Equipment Tags

These sidebar destinations are visible but do not currently provide complete record-management workflows:

| Screen | Current state | Use instead |
|---|---|---|
| **Pole Inventory** | Empty-state page; no inventory search/filter/edit tools | Designer pole list and Attributes |
| **Photo Analysis** | Empty-state page; no review queue | Designer Upload Photo and inspect the result |
| **Measurements** | Empty-state page; no annotation workstation | Designer Clearance and sheet dimensions |
| **Equipment Tags** | Empty-state page; no equipment tagging controls | Designer attachment properties |

Do not follow their descriptive text as evidence that an automatic field pipeline exists.

**Capture**, available through the smaller-screen navigation or `/capture`, shows a camera preview placeholder, category buttons, **Start camera**, and **Upload from gallery**. Those controls have no working capture/upload actions on that screen. Use **Upload Photo** inside the designer instead.

## 17. GIS Map

**Access:** Click **GIS Map**.

1. Wait for poles to load.
2. Search with **Address or lat,lng** and **Go**.
3. Choose **Road**, **Satellite**, **Terrain**, or **Hybrid**.
4. Use the location icon if you want your device location, or **Zoom to project** to fit markers.
5. Click a marker to select/inspect it.

The standalone map reads accessible stored pole records with GPS, up to 5,000. It is not explicitly filtered to the active designer project. Newly saved designer assemblies are not guaranteed to appear there as separate field pole records. Use the designer's own map to inspect the current design.

If the map says **Failed to load poles**, check connectivity and sign-in. A Google-service error is separate from a pole-record loading error. The standalone screen does not expose an import or edit workflow.

## 18. Reports and Notifications

### Reports

**Access:** Click **Reports**.

The page displays a **Work process flow**, an available-report list, and a cable-connection diagram. **Generate NESC PDF** opens the Pole Designer; it does not immediately download a report. Follow Section 14 from there.

The Photo measurement and Equipment inventory listings are informational, not working report-generation forms on this page.

### Notifications

Open **Notifications** from the sidebar or top bell. The current page shows **No notifications** without a working feed-management interface. Do not rely on it as a confirmed background-job alert system.

## 19. Extensions and project sharing

**Access:** Click **Extensions** to open **Extension Manager**.

Extensions are browser-installed `.poleshight` packages. They do not automatically synchronise across computers. Export copies before clearing browser storage.

### Import and enable

1. Click **Import / Open**, or drop a `.poleshight` package on the page.
2. Read validation errors/warnings.
3. If already installed, choose whether to replace it or install a separate copy in the browser confirmation.
4. New imports start **Disabled**.
5. Review the author, license, version, and requested permissions.
6. Turn **On**, read the consent dialog, and choose **Allow & enable** only if trusted.
7. Click **Open**.

**Cancel** refuses permission. Turning an extension off closes its running panel. Exporting content does not change its ownership or give you permission to redistribute it.

### Manage installed extensions

- **Export:** save the self-contained package.
- **Duplicate:** create a separate disabled copy with permissions cleared.
- **Delete:** confirm permanent removal; export a backup first.
- **Edit:** opens package metadata and file editing.

### Create and edit

1. Click **Create Extension** and enter a name.
2. Review Name, Version, Description, Author/creator, License, optional notices, minimum app version, panel title/height, and icon.
3. Select only the necessary permissions.
4. Click **Save** after reviewing validation.

The editor also exposes **Required settings (JSON)**, **Extension configuration (JSON)**, file tabs, **New file**, **Upload asset**, **Set as entry**, and **Remove file**. These are advanced authoring controls, not an automatic no-code tool builder. Leave unfamiliar package content unchanged or obtain help from its author. Invalid structured settings or unsafe/duplicate paths prevent saving. Newly requested permissions can disable an existing extension until reapproved.

Extensions run in an isolated panel with permission-gated capabilities. Isolation is not a guarantee that untrusted content is harmless; inspect permissions, particularly network access.

### Share a `.psi` project through an extension

1. Save your design as a local `.psi` file.
2. In Extensions, click **Create .psi Share Extension** and enter a name.
3. Enable it, review permissions, and click **Open**.
4. Inside the panel, click **Read a .psi file…** and select the file.
5. Review the displayed pole/span/plan-feature summary.
6. Click **Keep it in this extension**.
7. Close the panel and **Export** that extension as `.poleshight`.
8. The recipient imports and enables it, opens the panel, and clicks **Open in Pole Designer**.

**Write .psi file** saves an external project copy. Opening in the designer replaces current geometry; back up first and use **Save As Cloud…** to create a separate account-backed project afterward. Share only resources actually contained in the package; it does not bundle all browser-stored LiDAR and custom libraries automatically.

## 20. Engineering Library

**Access:** Click **Engineering Library**. Tabs appear in this order: **Files**, **Parts**, **Cables**, **Wood poles**, **Loading criteria**.

### Files: store reference documents

1. Select **Files**.
2. Choose **Category** and optionally fill **Description**, **Version / revision**, **Source URL or document**, and **Licence / permitted use**.
3. Drag files into the upload area or click **Browse Files**.
4. Wait for upload notifications and confirm the rows appear.

Categories are Cable and Conductor Data; Design Criteria Files; Sample Drawing Files; Survey Specifications; Pole and Structure Components; Crossarms and Insulators; Engineering Standards and Codes; Technical Reference Documents; and Other Engineering Files.

Supported files include PDF, CSV, TXT, XLS/XLSX, DOC/DOCX, JSON, XML, DXF, DWG, ZIP, PNG, and JPG/JPEG, up to 50 MB. Empty, oversized, unsupported, malformed structured, or signature-mismatched files are rejected. This validation is not a security/engineering certification or a guarantee every format can drive calculations.

### Find, review, and retain revisions

1. Use **Search files…**, **Filter by category**, and **Newest first / Name / Largest first**.
2. Click **Preview** or **Download**.
3. Change **Verification status** to Unverified, Under review, Approved, or Rejected as your organisation requires.
4. Use **Archive** to hide an older file from the normal list.
5. Tick **Show archived** and use **Restore** to make it visible again.

PDF, image, and selected text previews are available. CSV preview is limited and simple; download complex tables for reliable inspection. Other formats report that preview is unavailable. **Close** leaves the preview.

To replace a file, click **Replace**, select exactly one replacement, and review the upload. The old row is archived and the new row refers to the earlier file. The picker opens immediately; cancel it if you need to adjust revision/source fields before browsing again. **Cancel replace** exits replacement mode.

There is no permanent-delete button or dedicated revision timeline here. Archived rows are the available way to inspect older versions. Approval is a user-assigned status, not an automatic verification outcome.

**Important distinction:** Uploading a document to Files stores it as a reference. It does not automatically parse its cable or criteria values into the calculation library. Use the relevant specialised tab below.

### Parts

1. Open **Parts**.
2. Choose Type: **Crossarm**, **Insulator**, or **Guy wire**.
3. Enter **Part name** and **Source (datasheet, standard)**; both are required.
4. Enter verified catalog number, length/size, strength, and weight where known.
5. Click **Add part**.
6. Select it through **Library part** on a supported designer attachment.

Missing values remain **Datasheet required**. The form records limited attributes; a custom name/size alone does not generate a fully documented manufacturer mesh. Existing manufacturer/standards parts are listed separately. Custom entries have **Delete**; retain original datasheets before removal.

### Cables

1. Open **Cables** and choose your JSON/CSV cable file.
2. Use the columns shown on the screen: `name`, `material`, `stranding`, `codeWord`, `diameter_in`, `weight_lb_per_ft`, `ratedStrength_lb`, `ampacity_A`.
3. Review **Your cables**, sources, and **Not provided** values.
4. Select a loaded cable in the designer's conductor-size choices.
5. Check sag/loading results and any missing-input warnings.

Column names describe import fields, not interchangeable units. Supply inches, pounds per foot, pounds, and amps as labelled. Missing essential diameter/weight/strength blocks applicable calculations rather than supplying verified substitute values. Confirm ampacity against actual operating conditions.

Custom rows offer **Remove**. Built-in conductor properties are shown separately; their listing is not a guarantee of project suitability.

### Wood poles

1. Open **Wood poles**.
2. Select CSV, XLSX/XLS, or JSON from your permitted pole table/datasheet.
3. Include `species`, `class`, `length_ft`, `top_circumference_in`, and `circumference_6ft_in` as applicable; class and length are required.
4. Review imported rows and **Not provided** values.
5. In the designer, select matching species/class/length and inspect the pole taper.

These rows drive matching pole dimensions/taper. They do not automatically replace all strength or clearance assumptions with the imported table. **Remove / Remove all** removes custom rows from this browser.

### Loading criteria

1. Open **Loading criteria**.
2. Select JSON/CSV with `label`, `radialIce_in`, `wind_psf`, `temperature_F`, and `kConstant_lbft`.
3. Review every case and its source.
4. In the designer, choose the loaded case under **Loading criteria source**.
5. Confirm its ice, wind, temperature, and K values before applying results.

Missing values remain **Not provided**; do not assume a missing zero is equivalent to a verified zero. Imported sets offer **Remove**. Built-in NESC cases remain available.

**Persistence:** Parts, custom cables, wood-pole tables, and criteria sets are browser-local, unlike Files. Retain and reload original imports when changing device/browser/site address. Removing custom data is not protected by a comprehensive used-in-design deletion check.

## 21. Settings, Help, Profile, and sign out

### Settings

**Settings** currently shows Company, Units & measurement, AI models, and Integrations information cards. It has no working configuration forms on this page. Use the actual designer/unit/CRS controls where provided; do not expect these cards to save changes.

### Help

**Help & documentation** shows guide topics marked **Guide coming soon.** They do not open completed guides. This manual documents the currently available workflows instead.

### Profile

Open **Profile** through the smaller-screen bottom navigation or the same site's `/profile` address. It displays Email, Full name, Title, Phone, and assigned roles. It is read-only; there is no profile-edit form here.

### Sign out

1. Wait for save completion and keep a local backup if needed.
2. Click **Sign out** in the sidebar/drawer or Profile.
3. The sign-in screen opens.

Sign-out does not mean browser-local extensions, custom libraries, or LiDAR files were deleted. Use an appropriate browser profile on shared computers.

## 22. Troubleshooting

| Problem | What to check or do |
|---|---|
| Sign-in fails | Check email/password, connection, and the returned error. No reset-password workflow is provided in the current screen. |
| Project name cannot save | Enter a nonblank name; choose another if a duplicate is rejected. |
| Project not found | Return to Projects; confirm the account and that the project was not deleted. |
| Design shows local autosave | Open the intended project, or use Save As Cloud. Keep a local backup. |
| Cloud save fails | Do not close immediately. Save a local `.psi`, restore connectivity, and retry. |
| Opened file overwrote the current view | Local open replaces geometry. Use your backup; save imported work as a separate cloud project. |
| Pole partly hidden by a floating window | Move/close the window or hide a side panel, then Fit Full Pole. |
| Pole appears buried or far away | Confirm coordinates, CRS, units, terrain coverage, and saved/provisional base placement. Use the snap preview before applying. |
| Top elevation looks too low | Check whether Height is total length and Embed was subtracted once. Above Ground already excludes Embed. |
| LiDAR vanished after reload | Local uploads are in-memory. Reimport them; use Load into Viewer for stored downloads. |
| Stored LiDAR says File missing | Check browser/site/device and Retry Download if available. The registry entry alone is not the actual file. |
| Download pauses or fails | Read its status; retry/resume when available. Source availability and range support vary. Do not treat completed bytes as completed import. |
| Cloud seems aligned but elevation differs | Check vertical reference and an independent control. A datum label is not a conversion. |
| Snap skips a pole | Read the row note; check coverage, coordinates, conversion, and valid ground points. Do not invent ground over gaps. |
| Wire still uses manual sag | Enable Auto sag if recalculation is intended. Both poles must have saved point-cloud bases for the inclined-LiDAR calculation. |
| Clearance says REVIEW | Resolve missing criteria, ground gaps, or alignment warnings. REVIEW is not PASS. |
| Detected pole is a tree | Remove the candidate annotation and review thresholds; detection is geometric, not verified inventory. |
| Class preset finds nothing | That class code is absent. Presets do not create classifications. |
| Insulator body is missing | Check verified manufacturer envelope dimensions and design-component visibility. Do not fill blanks with unrelated defaults. |
| PDF-generated dimensions look authoritative | Compare provenance with the drawing; undetected fields may display defaults. |
| Photo-generated hardware is wrong | Inspect and correct it. Standard initial placement may remain if background analysis fails. |
| DWG cannot import/export natively | Convert DWG to DXF externally; DWG export here supplies DXF. |
| Map/Street View does not load | Check the actual permitted website address, required Google services, network, and error text. |
| No nearby Street View | Try a road within coverage; the nearest search uses a 100 m radius. |
| Street View is flat or misregistered | Read the overlay mode note. Google elevation may be unavailable; camera height, simplified meshes, and occlusion are approximate. |
| Report contains old findings | Re-run active-pole analysis, regenerate the preview, and inspect before downloading. |
| Report names/district are wrong | Some metadata is fixed and not editable in this workflow. Do not issue it as verified project metadata. |
| Library upload does not change calculations | Files stores references. Use Cables or Loading criteria to load structured calculation data. |
| Extension Open is disabled | Review and approve permissions through On before Open. |
| Screen has buttons but nothing happens | Check the unfinished-screen list; Capture, Settings, and other placeholders are not completed workflows. |

## 23. Glossary

| Term | Plain-language meaning |
|---|---|
| AGL / Above Ground | Height measured upward from local ground |
| Embedment | Pole length below ground |
| Ground elevation | Absolute ground/base height in a stated vertical reference |
| Span | Wire connection between poles/endpoints |
| Sag | Wire dip below the attachment-to-attachment chord |
| RTS | Rated tensile strength of a conductor |
| CRS | Coordinate system defining how X/Y values locate a place |
| EPSG code | Identifier for a recognised coordinate system |
| WGS84 | Geographic reference commonly used for latitude/longitude |
| Vertical datum | Reference used for elevations; different datums cannot be silently mixed |
| LiDAR / point cloud | Survey points representing measured surfaces and objects |
| LAS / LAZ | Point-cloud file formats; LAZ is compressed |
| Classification | Numeric category assigned to a point |
| Feature-code name | Display name associated with a source code |
| NESC | National Electrical Safety Code; applicable edition/rules must be verified |
| KMZ | Packaged geographic content for tools such as Google Earth |
| `.psi` | Local application project file |
| `.poleshight` | Extension package, optionally containing a shared project |

## 24. Coverage and verification limits

### Covered screens and features

This manual covers sign-in/account-creation forms, navigation, Dashboard, project creation/search/edit/deletion, project workspace, Pole Designer views and camera controls, manual/PDF/photo/transmission creation, pole and hardware configuration, attributes, conductor connections, general and network import, OCalc catalog controls, loading/sag/NESC results, clearances, LiDAR import/download/storage/alignment/classifications/pole detection, Street View controls and placement, Plan & Profile, exports, saving/backups, GIS Map, Reports, Notifications, Extensions/project sharing, Engineering Library, Settings, Help, Profile, and sign-out.

### Incomplete or unavailable areas

- **Capture:** presentation-only camera/upload controls.
- **Pole Inventory, Photo Analysis, Measurements, Equipment Tags, Notifications:** empty-state pages rather than completed record workflows.
- **Settings:** informational cards, not editable settings.
- **Help:** guide placeholders.
- **Profile:** read-only.
- **Reports:** informational page with a link into the designer.
- **Create Tower:** uses pole authoring, not a complete separate lattice tool.
- **Native DWG import/export and stub PLS/PFNG exports:** unavailable as working native conversions/exports.
- **OpenTopography and historical Street View picker:** not connected/implemented.
- **Edited-classification LAS/CSV export buttons:** not present in the classification panel.
- **Complete cross-device resource archive:** not provided by ordinary cloud project saving.

### How this manual was checked

The current screens and supporting workflow definitions were inspected read-only. Signed-in browser checks opened the main navigation destinations, library tabs, the photo dialog, the designer, and Street View controls. The legacy Plan & Profile address was confirmed to redirect to the designer. Dashboard content was confirmed after allowing loading time.

No project records, designs, application code, interface, configuration, or database were deliberately edited for this documentation review. Screenshots were inspected for review but are not embedded: they contain account-specific project information, and no fabricated screenshot or panorama has been substituted. The **Where to look** table and exact control names provide the visual orientation.

Live signup/email delivery, Google OAuth completion, real Street View panorama registration, Google elevation response, real-file LiDAR download/snap/sag agreement, file import accuracy, cloud-save round trips, extension execution, and generated reports were **not all exercised end to end** during this review. Their instructions were cross-checked against implemented controls and behavior, not claimed as successful tests with your survey/design. Data-dependent controls may appear only after suitable files, poles, endpoints, or selections are available.

Where this manual describes a limitation or preliminary result, preserve that distinction in your working process. Keep original source files and independent backups, and verify engineering outputs before issuing them.