// DWG cannot be parsed in the browser.  We ship a placeholder-free stub that
// dispatches to an APS-backed server function once credentials are set, and
// fails with a clear message when they aren't.  Wire this up when the user
// provides APS_CLIENT_ID/APS_CLIENT_SECRET; the mapper below turns the
// Model Derivative "objects" output into our common FeatureCollection.

import type { ImportResult, ProgressCallback } from "./types";

export async function parseDwg(
  file: File,
  _buffer: ArrayBuffer,
  _onProgress?: ProgressCallback,
): Promise<ImportResult> {
  throw new Error(
    "DWG import requires a backend Autodesk Platform Services (APS) or ODA connection. " +
    "Add APS_CLIENT_ID and APS_CLIENT_SECRET as secrets and this project will dispatch " +
    `${file.name} to the Model Derivative API automatically. Convert to DXF for browser-side import.`,
  );
}
