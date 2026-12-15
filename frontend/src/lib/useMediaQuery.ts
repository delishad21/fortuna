"use client";

import { useEffect, useState } from "react";

/** Whether a CSS media query matches; false until mounted, so server and first render agree. */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const list = window.matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return matches;
}

/** Phone width: below Tailwind's md breakpoint, where tables give way to cards. */
export const PHONE_QUERY = "(max-width: 767px)";
