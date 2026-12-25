import { useEffect, useState } from "react";

/** How long something that closes stays drawn. The same as `--duration-panel` in tokens.css. */
export const EXIT_MS = 180;

/**
 * Whether something that opens and closes should be drawn. It stays for a moment after it has
 * closed, so that it can leave the way it came. While it leaves it must be `inert`.
 */
export function usePresence(isOpen: boolean): boolean {
  const [isDrawn, setIsDrawn] = useState(isOpen);
  useEffect(() => {
    if (isOpen) {
      setIsDrawn(true);
      return undefined;
    }
    const timer = setTimeout(() => {
      setIsDrawn(false);
    }, EXIT_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isOpen]);
  return isOpen || isDrawn;
}
