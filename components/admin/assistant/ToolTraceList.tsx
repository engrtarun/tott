"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, Check, ChevronRight, CircleSlash } from "lucide-react";
import type { ToolTrace } from "@/lib/admin-assistant/types";

function StatusIcon({ status }: { status: ToolTrace["status"] }) {
  if (status === "ok") return <Check className="h-3 w-3 text-emerald-400" aria-hidden />;
  if (status === "error") return <AlertTriangle className="h-3 w-3 text-red-400" aria-hidden />;
  return <CircleSlash className="h-3 w-3 text-zinc-500" aria-hidden />;
}

export default function ToolTraceList({ traces }: { traces: ToolTrace[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  // The trace list is diagnostics: closed by default, opened by the admin.
  // A failed call opens it on its own so errors are never hidden.
  const [listOpen, setListOpen] = useState(() => traces.some((trace) => trace.status === "error"));
  const reduceMotion = useReducedMotion();

  if (traces.length === 0) return null;

  const hasError = traces.some((trace) => trace.status === "error");

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setListOpen((open) => !open)}
        aria-expanded={listOpen}
        className="flex w-full items-center gap-1.5 rounded-md px-1 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-500 transition-colors hover:text-zinc-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
      >
        <ChevronRight
          className={`h-3 w-3 shrink-0 transition-transform ${listOpen ? "rotate-90" : ""}`}
          aria-hidden
        />
        Tool trace · {traces.length}
        {hasError && !listOpen ? (
          <span className="ml-auto normal-case tracking-normal text-red-400/90">error</span>
        ) : null}
      </button>
      {listOpen ? (
        <ul className="mt-1 divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.08] bg-white/[0.02]">
        {traces.map((trace) => {
          const isOpen = openId === trace.id;
          return (
            <li key={trace.id}>
              <button
                type="button"
                onClick={() => setOpenId(isOpen ? null : trace.id)}
                aria-expanded={isOpen}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left transition-colors hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff9800]/60"
              >
                <ChevronRight
                  className={`h-3 w-3 shrink-0 text-zinc-500 transition-transform ${isOpen ? "rotate-90" : ""}`}
                  aria-hidden
                />
                <StatusIcon status={trace.status} />
                <span className="shrink-0 font-mono text-[11px] text-zinc-200">{trace.tool}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-500">
                  {trace.argsSummary || "—"}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                  {trace.status === "skipped" ? "cached" : `${trace.ms}ms`}
                </span>
              </button>
              <AnimatePresence initial={false}>
                {isOpen && (
                  <motion.div
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    transition={{ duration: 0.18, ease: "easeOut" }}
                    className="overflow-hidden"
                  >
                    <div className="space-y-1 border-t border-white/[0.06] bg-black/30 px-8 py-2 font-mono text-[11px] text-zinc-400">
                      <div className="break-words text-zinc-300">{trace.resultSummary}</div>
                      {trace.error ? <div className="text-red-300">{trace.error}</div> : null}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </li>
          );
        })}
        </ul>
      ) : null}
    </div>
  );
}
