// ToTT brand mark: an eight-spoke asterisk used as the assistant's quiet
// identity (header, empty state, sidebar). One shape, currentColor.

export default function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      aria-hidden
      className={className}
    >
      <path d="M12 2.8v18.4M2.8 12h18.4M5.5 5.5l13 13M18.5 5.5l-13 13" />
    </svg>
  );
}
