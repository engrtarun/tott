"use client";

import { useEffect, type DependencyList, type RefObject } from "react";

type Gsap = typeof import("gsap")["gsap"];

let loader: Promise<Gsap> | null = null;

function loadGsap(): Promise<Gsap> {
  if (!loader) {
    loader = import("gsap").then((mod) => mod.gsap ?? mod.default);
  }
  return loader;
}

/**
 * Run a GSAP effect scoped to `scopeRef`. GSAP is imported lazily on the
 * client so SSR and reduced-motion sessions pay nothing.
 */
export function useGsapEffect(
  scopeRef: RefObject<HTMLElement | null>,
  effect: (gsap: Gsap, root: HTMLElement) => void | (() => void),
  deps: DependencyList,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let cleanup: void | (() => void);
    void loadGsap()
      .then((gsap) => {
        if (cancelled) return;
        const root = scopeRef.current;
        if (!root) return;
        cleanup = effect(gsap, root);
      })
      .catch(() => {
        // Animation is progressive enhancement only.
      });
    return () => {
      cancelled = true;
      if (typeof cleanup === "function") cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);
}
