import { describe, it, expect } from "vitest";
import { parseGoogleMapsCoordinate, resolveRowCoordinates } from "../coordinate-parse";
import { parseCsv, autoMapColumns, detectCoordinateFormat, mapRows } from "../csv";
import { parsePoleSchedule, buildScheduleDesign, parseLatLng } from "../pole-schedule";
import { mergeCsv, validateNetwork } from "../routes";

describe("Google Maps coordinate parsing & validation", () => {
  it("parses Format 2 combined Google Maps coordinates accurately (Lat, Lng)", () => {
    const r = parseGoogleMapsCoordinate("17.385044, 78.486671");
    expect(r).toEqual({ ok: true, lat: 17.385044, lng: 78.486671 });
  });

  it("supports negative coordinates and preserves full decimal precision", () => {
    const r = parseGoogleMapsCoordinate("  -33.86881974 ,  -151.20929551  ");
    expect(r).toEqual({ ok: true, lat: -33.86881974, lng: -151.20929551 });
  });

  it("never interchanges Latitude and Longitude when Latitude exceeds 90", () => {
    const r = parseGoogleMapsCoordinate("95.123456, 78.486671");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/Latitude.*-90 to \+90/i);
    expect(parseLatLng("95.123456, 78.486671")).toBeNull();
  });

  it("rejects out-of-range Longitude, empty, missing part, extra commas, and non-numeric values", () => {
    expect(parseGoogleMapsCoordinate("17.385044, 181.5").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("17.385044, -180.0001").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("17.385044").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("17.385044, ").ok).toBe(false);
    expect(parseGoogleMapsCoordinate(", 78.486671").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("17.385044, 78.486671, 400").ok).toBe(false);
    expect(parseGoogleMapsCoordinate("17.38abc, 78.486671").ok).toBe(false);
  });

  it("maps Format 1 (separate Latitude / Longitude) and preserves dynamic attributes", () => {
    const csv = [
      "Pole Number,Latitude,Longitude,Pole Height,Feeder,Owner",
      "P-01,17.385044,78.486671,45,F-12,Utility A",
      "P-02,17.440100,78.348900,40,F-12,Utility B",
    ].join("\n");
    const table = parseCsv(csv);
    const mapping = autoMapColumns(table.headers);
    expect(detectCoordinateFormat(mapping)).toBe("separate");
    const rows = mapRows(table, mapping);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      poleNumber: "P-01",
      lat: 17.385044,
      lng: 78.486671,
      height_ft: 45,
      coordFormat: "separate",
      custom: { Feeder: "F-12", Owner: "Utility A" },
    });
    expect(rows[0]?.coordError).toBeUndefined();
  });

  it("maps Format 2 (combined Google Maps Coordinates column) into separate lat/lng", () => {
    const csv = [
      'Pole Number,Coordinates,District',
      'P-01,"17.385044, 78.486671",Central',
      'P-02,"17.440100, 78.348900",West',
      'P-03,"92.000000, 78.348900",BadLat',
      'P-04,"17.440100, 78.348900, 12",ExtraComma',
    ].join("\n");
    const table = parseCsv(csv);
    const mapping = autoMapColumns(table.headers);
    expect(detectCoordinateFormat(mapping)).toBe("combined");
    const rows = mapRows(table, mapping);
    expect(rows[0]?.lat).toBe(17.385044);
    expect(rows[0]?.lng).toBe(78.486671);
    expect(rows[0]?.custom["District"]).toBe("Central");
    expect(rows[1]?.lat).toBe(17.4401);
    expect(rows[1]?.lng).toBe(78.3489);
    expect(rows[2]?.coordError).toMatch(/Latitude/i);
    expect(rows[3]?.coordError).toMatch(/Extra comma/i);

    const { poles } = mergeCsv([], [], rows);
    expect(poles).toHaveLength(2);
    const report = validateNetwork({ routes: [], poles, records: rows, crs: "EPSG:4326" });
    expect(report.ok).toBe(false);
    expect(report.issues.filter((i) => i.code === "invalid_row_coordinates")).toHaveLength(2);
  });

  it("maps Format 3 (GIS X = Longitude, Y = Latitude) accurately", () => {
    const csv = [
      "Pole Number,X,Y,Circuit",
      "P-10,78.486671,17.385044,C1",
      "P-11,-122.419416,37.774929,C2",
    ].join("\n");
    const table = parseCsv(csv);
    const mapping = autoMapColumns(table.headers);
    expect(detectCoordinateFormat(mapping)).toBe("xy");
    const rows = mapRows(table, mapping, { crs: "EPSG:4326" });
    expect(rows[0]).toMatchObject({ lat: 17.385044, lng: 78.486671, x: 78.486671, y: 17.385044 });
    expect(rows[1]).toMatchObject({ lat: 37.774929, lng: -122.419416 });
  });

  it("handles pole schedule CSV with Google Maps coordinates, X/Y, and dynamic attributes", async () => {
    const csv = [
      'POLE NUMBER,Coordinates,POLE HEIGHT,Feeder ID',
      'P1,"17.385044, 78.486671",45,FDR-9',
      'P2,"17.440100, 78.348900",40,FDR-9',
    ].join("\n");
    const file = new File([csv], "poles.csv", { type: "text/csv" });
    const schedule = await parsePoleSchedule(file);
    expect(schedule.issues.filter((i) => i.level === "error")).toHaveLength(0);
    const built = buildScheduleDesign(schedule);
    expect(built.poles).toHaveLength(2);
    expect(built.poles[0]?.gpsLat).toBe(17.385044);
    expect(built.poles[0]?.gpsLng).toBe(78.486671);
    expect(built.poles[0]?.attributes?.["Feeder ID"]).toBe("FDR-9");

    const xyResolved = resolveRowCoordinates({ xRaw: "78.486671", yRaw: "17.385044" });
    expect(xyResolved).toEqual({ lat: 17.385044, lng: 78.486671, x: 78.486671, y: 17.385044, format: "xy" });
  });
});