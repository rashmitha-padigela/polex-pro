import { describe, it, expect, beforeAll } from "vitest";
import { JSDOM } from "jsdom";
import type { ImportResult } from "../types";

let parseKml: typeof import("../kml").parseKml;
let classifyKmlAssets: typeof import("../kml-assets").classifyKmlAssets;

const MIXED_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Mixed feeder</name>
  <Folder><name>Poles</name>
    <Placemark><name>Pole A</name><Point><coordinates>-97.1,30.1,250</coordinates></Point></Placemark>
    <Placemark><name>Pole B</name><Point><coordinates>-97.101,30.1,251</coordinates></Point></Placemark>
  </Folder>
  <Folder><name>Conductors</name>
    <Placemark><name>Primary 1 A-B</name><LineString><altitudeMode>absolute</altitudeMode>
      <coordinates>-97.1,30.1,258 -97.1005,30.1,256 -97.101,30.1,259</coordinates></LineString></Placemark>
    <Placemark><name>Primary 1 A-B label</name><Point><coordinates>-97.1005,30.1,257</coordinates></Point></Placemark>
    <Placemark><name>Neutral shield wire</name><LineString>
      <coordinates>-97.1,30.1,252 -97.101,30.1,252</coordinates></LineString></Placemark>
  </Folder>
  <Folder><name>Equipment</name>
    <Placemark><name>Transformer 25 kVA</name><Point><coordinates>-97.101,30.1,245</coordinates></Point></Placemark>
    <Placemark><name>Cutout fuse</name><Point><coordinates>-97.101,30.10001,246</coordinates></Point></Placemark>
    <Placemark><name>Down guy anchor</name><LineString>
      <coordinates>-97.101,30.1,251 -97.1012,30.1,240</coordinates></LineString></Placemark>
  </Folder>
</Document></kml>`;

async function load(text: string): Promise<ImportResult> {
  return parseKml(new File([text], "mixed.kml"), text);
}

describe("generic KML asset classification", () => {
  beforeAll(async () => {
    const dom = new JSDOM("<!doctype html><html></html>");
    (globalThis as Record<string, unknown>).DOMParser = dom.window.DOMParser;
    (globalThis as Record<string, unknown>).document ??= dom.window.document;
    parseKml = (await import("../kml")).parseKml;
    classifyKmlAssets = (await import("../kml-assets")).classifyKmlAssets;
  });

  it("classifies poles, cables and equipment by their real type", async () => {
    const res = await load(MIXED_KML);
    const { counts, poleFeatures } = classifyKmlAssets(res);

    expect(poleFeatures).toHaveLength(2);
    expect(poleFeatures.map((f) => f.properties.labels?.name).sort()).toEqual(["Pole A", "Pole B"]);

    expect(counts.conductor).toBe(1);
    expect(counts.groundwire).toBe(1);
    expect(counts.guy).toBe(1);
    expect(counts.transformer).toBe(1);
    expect(counts.hardware).toBe(1);
    expect(counts.pole).toBe(2);
  });

  it("never turns a cable or equipment placemark into a pole", async () => {
    const res = await load(MIXED_KML);
    const { poleFeatures } = classifyKmlAssets(res);
    const names = poleFeatures.map((f) => String(f.properties.labels?.name ?? ""));
    expect(names.some((n) => /label|transformer|fuse|guy|neutral|primary/i.test(n))).toBe(false);
  });

  it("preserves geometry and elevation for cables", async () => {
    const res = await load(MIXED_KML);
    const { model } = classifyKmlAssets(res);
    const cable = model.assets.find((a) => a.type === "conductor")!;
    expect(cable.geometries[0].kind).toBe("LineString");
    expect(cable.geometries[0].coordinates).toHaveLength(3);
    expect(cable.geometries[0].coordinates[0][2]).toBe(258);
    expect(cable.altitudeMode).toBe("absolute");
  });

  it("is idempotent — re-running gives identical classification", async () => {
    const res = await load(MIXED_KML);
    const a = classifyKmlAssets(res);
    const b = classifyKmlAssets(res);
    expect(b.counts).toEqual(a.counts);
    expect(b.model.assets.map((x) => x.type)).toEqual(a.model.assets.map((x) => x.type));
  });

  it("still imports a plain untyped point list as poles (backward compatible)", async () => {
    const plain = `<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document>
      <Placemark><name>101</name><Point><coordinates>-97.2,30.2,200</coordinates></Point></Placemark>
      <Placemark><name>102</name><Point><coordinates>-97.201,30.2,201</coordinates></Point></Placemark>
    </Document></kml>`;
    const res = await load(plain);
    const { poleFeatures, counts } = classifyKmlAssets(res);
    expect(poleFeatures).toHaveLength(2);
    expect(counts.pole).toBe(2);
  });

  it("never turns wire-section callout points into poles", async () => {
    const kml = `<?xml version="1.0"?><kml xmlns="http://earth.google.com/kml/2.1"><Document>
      <Style id="sectionInfo0"><IconStyle><color>00ffffff</color></IconStyle></Style>
      <Placemark><name>71</name><Point><coordinates>-98.17,29.93,0</coordinates></Point></Placemark>
      <Placemark><name>72</name><Point><coordinates>-98.171,29.93,0</coordinates></Point></Placemark>
      <Placemark><styleUrl>#sectionInfo0</styleUrl><Point><coordinates>-98.1705,29.93,10</coordinates></Point></Placemark>
      <Placemark><Point><coordinates>-98.1706,29.93,10</coordinates></Point></Placemark>
    </Document></kml>`;
    const { poleFeatures } = classifyKmlAssets(await load(kml));
    expect(poleFeatures.map((f) => f.properties.labels?.name)).toEqual(["71", "72"]);
  });
});
