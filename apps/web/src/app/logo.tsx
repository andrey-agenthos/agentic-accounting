/** The tabula logo: the drawn lowercase "t" with its amber dot (the ".ba" of the domain) right beside it, then "abula" in the app font. Text takes the current colour. */
export function TabulaMark({ className, label }: { className?: string; label: string }) {
  return (
    <svg viewBox="316 52 240 66" className={className} role="img" aria-label={label}>
      <path d="M338 58V100Q338 112 350 112M322 76H356" stroke="currentColor" strokeWidth="4" strokeLinecap="round" fill="none" />
      <circle cx="363" cy="109.5" r="4" fill="#F2A541" />
      <text x="372" y="112" fill="currentColor" fontFamily="inherit" fontSize="70" fontWeight="400" letterSpacing="-0.5" aria-hidden>
        abula
      </text>
    </svg>
  );
}
