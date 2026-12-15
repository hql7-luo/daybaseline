// A jump of 2 kg or more within three days is more likely a scale or entry error than real change.
// When the next weigh-in returns to the earlier level, only the reading in the middle is flagged.
export function weightJumps(points: { day: string; kg: number }[]) {
  const jumps = new Map<string, number>();
  const sorted = [...points].sort((a, b) => a.day.localeCompare(b.day));
  const close = (a: { day: string }, b: { day: string }) => (Date.parse(b.day) - Date.parse(a.day)) / 864e5 <= 3;
  sorted.forEach((point, index) => {
    const previous = sorted[index - 1];
    if (!previous || !close(previous, point) || Math.abs(point.kg - previous.kg) < 2) return;
    const before = sorted[index - 2];
    // Coming back down from a flagged spike is not a second jump.
    if (before && jumps.has(previous.day) && close(before, previous) && Math.abs(point.kg - before.kg) < 2) return;
    jumps.set(point.day, point.kg - previous.kg);
  });
  return jumps;
}
