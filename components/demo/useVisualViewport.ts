"use client";

import { useEffect } from "react";

export function useVisualViewport(
  ref: React.RefObject<HTMLElement | null>
): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof window === "undefined") return;

    const vv = window.visualViewport;
    if (!vv) return;

    const sync = () => {
      el.style.setProperty("--vv-height", `${Math.round(vv.height)}px`);
      el.style.setProperty("--vv-offset-top", `${Math.round(vv.offsetTop)}px`);
    };

    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);

    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, [ref]);
}
