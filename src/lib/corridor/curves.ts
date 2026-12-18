/** Exact catenary through unequal endpoints, constrained by mid-chord sag. */
export function catenaryPoints(a: [number, number, number], b: [number, number, number], sag: number, segments = 48): [number, number, number][] {
  if (![...a, ...b, sag].every(Number.isFinite) || sag < 0) return [];
  const L = Math.hypot(b[0] - a[0], b[2] - a[2]), dy = b[1] - a[1];
  if (L < 1e-6 || sag === 0) return [a, b];
  const midSag = (scale: number) => {
    const q = L / (2 * scale), s = 2 * scale * Math.sinh(q);
    return scale * Math.sqrt(1 + (dy / s) ** 2) * (2 * Math.sinh(q / 2) ** 2);
  };
  let lo = L / 40, hi = Math.max(L * L / (8 * sag) * 4, L);
  for (let k = 0; k < 30 && midSag(hi) > sag; k++) hi *= 2;
  for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (midSag(m) > sag) lo = m; else hi = m; }
  const scale = (lo + hi) / 2;
  const x0 = L / 2 - scale * Math.asinh(dy / (2 * scale * Math.sinh(L / (2 * scale))));
  return Array.from({ length: segments + 1 }, (_, i) => {
    const t = i / segments, x = t * L;
    // cosh(u)-cosh(v) in a cancellation-safe form.
    const y = a[1] + 2 * scale * Math.sinh((x - 2 * x0) / (2 * scale)) * Math.sinh(x / (2 * scale));
    return [a[0] + (b[0] - a[0]) * t, i === segments ? b[1] : y, a[2] + (b[2] - a[2]) * t];
  });
}
