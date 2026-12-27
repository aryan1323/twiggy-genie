/** The banana leaf: Twiggy's plate. We see half of it, so the thick midrib stays at the edge, clear of the text. */
export function LeafVeins() {
  const ribs = Array.from({ length: 17 }, (_, i) => i * 70 - 60);
  return (
    <svg className="veins" viewBox="0 0 400 900" preserveAspectRatio="none" aria-hidden="true">
      {ribs.map((y) => <path key={y} d={`M392 ${y + 60} C 280 ${y + 34}, 130 ${y}, -10 ${y - 74}`} />)}
      <path className="midrib" d="M396 -10 C 388 260, 390 600, 397 910" />
    </svg>
  );
}
