/** Missing or invalid inputs fail validation; they are not evidence of overload. */
export function usageVerdict(value: number | null | undefined): "pass" | "fail" {
  return value != null && Number.isFinite(value) && value >= 0 && value <= 100 ? "pass" : "fail";
}