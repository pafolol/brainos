/** The BrainOS mark: an evoked-potential trace rising out of a baseline. */
export function Logo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <rect x="1.5" y="1.5" width="29" height="29" rx="9" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      <path
        d="M6 19h4.2c1 0 1.5-.5 1.9-1.4l2.6-7.2c.4-1 1.7-1 2 .1l2.4 10.3c.3 1.1 1.6 1.2 2.1.2l1-2c.3-.6.8-1 1.5-1H26"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
