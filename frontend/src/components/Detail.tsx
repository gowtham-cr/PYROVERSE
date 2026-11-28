import type { ReactNode } from "react";
import { type DetailTag, isVisible, useUserMode } from "../stores/userMode";

/** Renders children only in user modes that show this kind of detail. */
export function Detail({ tag, children }: { tag: DetailTag; children: ReactNode }) {
  const mode = useUserMode((s) => s.mode);
  return isVisible(mode, tag) ? <>{children}</> : null;
}
