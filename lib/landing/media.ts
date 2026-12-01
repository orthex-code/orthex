// Media-query helpers (ported from the original module 61428).
export const PHONE_QUERY = "(max-width: 767px)";
export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function matches(query: string): boolean {
  return typeof window !== "undefined" && window.matchMedia(query).matches;
}

export const isPhoneViewport = () => matches(PHONE_QUERY);
export const prefersReducedMotion = () => matches(REDUCED_MOTION_QUERY);
/** Phones and reduced-motion users skip entrance effects (reveal, scramble, dot icons). */
export const skipsEntranceMotion = () => matches(`${PHONE_QUERY}, ${REDUCED_MOTION_QUERY}`);
export const canHover = () => matches("(hover: hover) and (pointer: fine)");
