// A dot for the observation and a tick for the comparison. Neither direction
// implies improvement. Keep the scale fixed across reference switches.
export function ReadingScale({
  current,
  reference,
  domain,
}: {
  current: number;
  reference: number;
  domain: number[];
}) {
  const values = [Number(current), Number(reference), ...domain.map(Number)].filter(Number.isFinite);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const point = (value: number) => (span ? ((value - low) / span) * 100 : 50);
  return (
    <span className="ps-reading-scale" aria-hidden>
      <i
        style={{
          left: point(Math.min(current, reference)) + "%",
          right: 100 - point(Math.max(current, reference)) + "%",
        }}
      />
      <i style={{ left: point(reference) + "%" }} />
      <i style={{ left: point(current) + "%" }} />
    </span>
  );
}
