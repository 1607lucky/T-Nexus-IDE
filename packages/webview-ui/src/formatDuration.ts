export function formatDuration(ms: number | undefined): string | undefined {
  if (ms === undefined || !Number.isFinite(ms)) {
    return undefined;
  }
  const total = Math.max(0, ms);
  if (total < 1000) {
    return `${(total / 1000).toFixed(1)}s`;
  }
  const seconds = Math.round(total / 1000);
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}
