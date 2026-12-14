/**
 * Computes the next snapped slider value for a PageUp/PageDown key (±10% of range).
 * Returns `null` if the key is not PageUp/PageDown or if the clamped value is unchanged.
 */
export function pageStepValue(
  key: string,
  value: number,
  min: number,
  max: number,
  step: number,
): number | null {
  if (key !== 'PageUp' && key !== 'PageDown') return null;
  const delta = (max - min) * 0.1 * (key === 'PageUp' ? 1 : -1);
  const snapped = Math.round((value + delta - min) / step) * step + min;
  const next = Math.min(max, Math.max(min, snapped));
  return next === value ? null : next;
}
