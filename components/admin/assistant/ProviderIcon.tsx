// Provider identity icons for the assistant. Groq, OpenRouter, Qwen, Gemini
// and the admin avatar use the image assets supplied for this UI; Auto keeps
// the quiet monochrome sparkle used in the composer.

type ProviderIconProps = {
  provider?: string | null;
  className?: string;
};

function providerIconSrc(provider?: string | null): string | null {
  switch ((provider ?? "").trim().toLowerCase()) {
    case "groq":
      return "/admin-assistant/provider-groq.png";
    case "openrouter":
      return "/admin-assistant/provider-openrouter.png";
    case "qwen":
      return "/admin-assistant/provider-qwen.png";
    case "gemini":
      return "/admin-assistant/provider-gemini.png";
    case "admin":
      return "/admin-assistant/admin-avatar.png";
    default:
      return null;
  }
}

function SparkIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 1.1c.58 3.34 1.96 4.72 5.3 5.3-3.34.58-4.72 1.96-5.3 5.3-.58-3.34-1.96-4.72-5.3-5.3 3.34-.58 4.72-1.96 5.3-5.3Z" />
    </svg>
  );
}

export { providerIconSrc };
export default function ProviderIcon({ provider, className }: ProviderIconProps) {
  const src = providerIconSrc(provider);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden ${className ?? ""}`}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" aria-hidden className="h-full w-full object-cover" />
      ) : (
        <SparkIcon className="h-[72%] w-[72%]" />
      )}
    </span>
  );
}
