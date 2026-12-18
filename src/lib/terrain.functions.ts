import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Fixed public DEM provider; company session is verified by global function middleware. */
export const fetchTerrainTile = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => z.object({ z: z.number().int().min(1).max(14), x: z.number().int().nonnegative(), y: z.number().int().nonnegative() })
    .refine(v => v.x < 2 ** v.z && v.y < 2 ** v.z, "Invalid terrain tile coordinates").parse(input))
  .handler(async ({ data }) => {
    const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${data.z}/${data.x}/${data.y}.png`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error("Terrain tile is unavailable. Retry or load survey / LiDAR ground points.");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > 2000000 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) throw new Error("Terrain provider returned an invalid tile.");
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return { png: btoa(binary), source: "AWS Terrain Tiles DEM", verticalDatum: "Provider DEM — vertical datum not verified" };
  });