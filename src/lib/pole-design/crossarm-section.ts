/** Geometry only: never infer material strength or a manufacturer's capacity. */
export function crossarmSection(props: Record<string, unknown>) {
  const blank = (v: unknown) => v == null || String(v).trim() === '';
  const positive = (v: unknown): number | null => {
    if (blank(v)) return null;
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const width = positive(props['thickness_in']), depth = positive(props['depth_in']);
  // Solid rectangular wood only. Hollow, built-up and unspecified sections need entered moduli.
  const material = String(props['material'] ?? '').trim().toLowerCase();
  const geometry = String(props['geometry'] ?? '').trim().toLowerCase();
  const solid = ['wood', 'solid wood', 'solid sawn wood'].includes(material)
    && ['', 'solid', 'rectangle', 'rectangular', 'solid rectangular'].includes(geometry);
  const derive = solid && width !== null && depth !== null;
  const xDerived = blank(props['sectionX_in3']) && derive;
  const zDerived = blank(props['sectionZ_in3']) && derive;
  return {
    sx: xDerived ? width * depth ** 2 / 6 : positive(props['sectionX_in3']),
    sz: zDerived ? depth * width ** 2 / 6 : positive(props['sectionZ_in3']),
    xDerived, zDerived,
  };
}