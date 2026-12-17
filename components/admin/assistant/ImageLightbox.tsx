"use client";

import { useEffect } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Eye, X } from "lucide-react";

export type LightboxImage = {
  dataUrl: string;
  name: string;
  description?: string;
};

type Props = {
  image: LightboxImage | null;
  onClose: () => void;
};

export default function ImageLightbox({ image, onClose }: Props) {
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (!image) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [image, onClose]);

  return (
    <AnimatePresence>
      {image ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-label={`Image preview: ${image.name}`}
          onClick={onClose}
        >
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c10] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-3 py-2">
              <span className="min-w-0 truncate font-mono text-[11px] text-zinc-300">{image.name}</span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close image preview"
                className="shrink-0 rounded-md p-1.5 text-zinc-400 transition-colors hover:bg-white/[0.08] hover:text-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-auto bg-black/40 p-2 sm:p-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image.dataUrl}
                alt={image.description ?? image.name}
                className="mx-auto max-h-[68vh] w-auto max-w-full rounded-lg object-contain"
              />
            </div>
            {image.description ? (
              <div className="max-h-36 shrink-0 overflow-y-auto border-t border-white/[0.08] px-3 py-2.5 text-[11px] leading-relaxed text-zinc-400">
                <div className="mb-1 flex items-center gap-1 font-mono text-[9px] uppercase tracking-[0.16em] text-emerald-300/90">
                  <Eye className="h-3 w-3" aria-hidden />
                  Vision description · untrusted observation
                </div>
                {image.description}
              </div>
            ) : null}
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
