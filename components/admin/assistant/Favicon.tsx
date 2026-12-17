"use client";

import { useState } from "react";
import { Globe } from "lucide-react";

/**
 * Circular site icon for a source domain. Uses the public favicon endpoint and
 * falls back to the first letter / globe glyph when the image fails or the
 * domain is empty.
 */
export default function Favicon({
  domain,
  className,
  title,
}: {
  domain: string;
  className?: string;
  title?: string;
}) {
  const clean = domain.replace(/^www\./i, "").trim().toLowerCase();
  const [failedDomain, setFailedDomain] = useState<string | null>(null);
  const failed = failedDomain !== null && failedDomain === clean;

  if (!clean || failed) {
    return (
      <span
        className={`inline-flex items-center justify-center overflow-hidden bg-[#1b1b20] text-zinc-300 ${className ?? ""}`}
        aria-hidden
        title={title}
      >
        {clean ? (
          <span className="text-[0.62em] font-semibold uppercase leading-none tracking-tight">
            {clean.slice(0, 1)}
          </span>
        ) : (
          <Globe className="h-[62%] w-[62%]" />
        )}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(clean)}&sz=64`}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailedDomain(clean)}
      title={title}
      className={className}
    />
  );
}
