export function countdown(ms: number): string {
  if (ms <= 0) return 'Ready to open';
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.ceil((ms % 3_600_000) / 60_000);
  return d > 0 ? `Opens in ${d}d ${h}h` : h > 0 ? `Opens in ${h}h ${m}m` : `Opens in ${m}m`;
}
