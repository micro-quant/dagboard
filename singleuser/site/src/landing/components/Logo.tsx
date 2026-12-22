// dagboard.ai's wordmark, from the app's own logo paths, drawn in the page's ink and
// teal so that they follow light and dark sections (--logo-ink, --logo-accent).

const WORDMARK_INK = [
  'M3.5 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M23.5 6V40',
  'M34 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M54 20V40',
  'M64.5 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M84.5 20V43a10 10 0 0 1 -16 9',
  'M95 6V40M95 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0',
  'M125.5 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0',
  'M156 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M176 20V40',
  'M186.5 20V40M186.5 31a11 11 0 0 1 11 -11',
  'M206 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M226 6V40',
];

const WORDMARK_ACCENT = ['M236.5 40h0', 'M247 30a10 10 0 1 0 20 0a10 10 0 1 0 -20 0M267 20V40', 'M277.5 20V40M277.5 11h0'];

export function Wordmark({ height = 22, className }: { height?: number; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 281 56"
      height={height}
      width={(height * 281) / 56}
      fill="none"
      strokeWidth="5"
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label="dagboard.ai"
    >
      {WORDMARK_INK.map((d) => (
        <path key={d} d={d} stroke="var(--logo-ink, #1d2b36)" />
      ))}
      {WORDMARK_ACCENT.map((d) => (
        <path key={d} d={d} stroke="var(--logo-accent, #2f8f94)" />
      ))}
    </svg>
  );
}
