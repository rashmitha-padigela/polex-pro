// Horizontal datum shift between GPS (WGS84 ≈ ITRF2014) and NAD83(2011).
// Uses the NGS/EPSG 14-parameter time-dependent Helmert transformation
// ITRF2014 → NAD83(2011) (EPSG:9774-equivalent, coordinate-frame convention,
// reference epoch 2010.0) — the same parameters PROJ applies.

const AS = Math.PI / (180 * 3600); // arc-seconds → radians
const P = {
  t0: 2010.0,
  tx: 1.0053, ty: -1.90921, tz: -0.54157, rx: 0.02678138, ry: -0.00042027, rz: 0.01093206, s: 0.36891e-9,
  dtx: 0.00079, dty: -0.0006, dtz: -0.00144, drx: 6.667e-5, dry: -0.00075744, drz: -5.133e-5, ds: -0.07201e-9,
};
const A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F); // GRS80 (WGS84 differs by 0.1 mm)

function toCart(lat: number, lng: number, h: number) {
  const φ = (lat * Math.PI) / 180, λ = (lng * Math.PI) / 180;
  const N = A / Math.sqrt(1 - E2 * Math.sin(φ) ** 2);
  return [(N + h) * Math.cos(φ) * Math.cos(λ), (N + h) * Math.cos(φ) * Math.sin(λ), (N * (1 - E2) + h) * Math.sin(φ)];
}
function toGeo([x, y, z]: number[]) {
  const λ = Math.atan2(y, x), p = Math.hypot(x, y);
  let φ = Math.atan2(z, p * (1 - E2)), h = 0;
  for (let i = 0; i < 6; i++) {
    const N = A / Math.sqrt(1 - E2 * Math.sin(φ) ** 2);
    h = p / Math.cos(φ) - N;
    φ = Math.atan2(z, p * (1 - (E2 * N) / (N + h)));
  }
  return { lat: (φ * 180) / Math.PI, lng: (λ * 180) / Math.PI, h };
}
function helmert(c: number[], epoch: number, sign: 1 | -1) {
  const dt = epoch - P.t0;
  const tx = sign * (P.tx + P.dtx * dt), ty = sign * (P.ty + P.dty * dt), tz = sign * (P.tz + P.dtz * dt);
  const rx = sign * (P.rx + P.drx * dt) * AS, ry = sign * (P.ry + P.dry * dt) * AS, rz = sign * (P.rz + P.drz * dt) * AS;
  const k = 1 + sign * (P.s + P.ds * dt);
  const [x, y, z] = c;
  // Coordinate-frame rotation convention.
  return [tx + k * (x + rz * y - ry * z), ty + k * (-rz * x + y + rx * z), tz + k * (ry * x - rx * y + z)];
}

/** GPS (WGS84/ITRF2014) → NAD83(2011) at the given epoch (decimal year). */
export function wgs84ToNad83(lat: number, lng: number, h: number, epoch: number) {
  return toGeo(helmert(toCart(lat, lng, h), epoch, 1));
}
/** NAD83(2011) → GPS (WGS84/ITRF2014); exact inverse by fixed-point refinement. */
export function nad83ToWgs84(lat: number, lng: number, h: number, epoch: number) {
  const target = toCart(lat, lng, h);
  let c = helmert(target, epoch, -1);
  for (let i = 0; i < 3; i++) {
    const f = helmert(c, epoch, 1);
    c = [c[0] + target[0] - f[0], c[1] + target[1] - f[1], c[2] + target[2] - f[2]];
  }
  return toGeo(c);
}

export function decimalYear(d = new Date()) {
  const y = d.getUTCFullYear(), s = Date.UTC(y, 0, 1), e = Date.UTC(y + 1, 0, 1);
  return y + (d.getTime() - s) / (e - s);
}

/** True when a CRS text is a US NAD83 realization (not NAD83(CSRS), which uses a different shift). */
export function isUsNad83(text: string | null | undefined) {
  if (!text) return false;
  return /NAD\s?_?83|North_American_Datum_1983|North American Datum 1983/i.test(text) && !/CSRS/i.test(text);
}
