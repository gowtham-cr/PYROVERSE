import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * User modes change how much detail the UI shows, never the physics.
 * The same inputs give the same numbers in every mode.
 */
export const USER_MODES = ["student", "researcher", "engineer"] as const;
export type UserMode = (typeof USER_MODES)[number];

export const MODE_INFO: Record<UserMode, { label: string; description: string }> = {
  student: {
    label: "Student",
    description: "Guided defaults and explanations of each process step.",
  },
  researcher: {
    label: "Researcher",
    description: "All parameters, kinetic parameter sets and model details.",
  },
  engineer: {
    label: "Engineer",
    description: "Performance indicators, stream tables, scale-up and optimization.",
  },
};

/** Content tagged with these modes is shown in each mode. */
export type DetailTag = "explanation" | "model_detail" | "engineering_detail";

const VISIBLE: Record<UserMode, ReadonlySet<DetailTag>> = {
  student: new Set(["explanation"]),
  researcher: new Set(["model_detail"]),
  engineer: new Set(["model_detail", "engineering_detail"]),
};

export function isVisible(mode: UserMode, tag: DetailTag): boolean {
  return VISIBLE[mode].has(tag);
}

interface UserModeState {
  mode: UserMode;
  setMode: (mode: UserMode) => void;
}

export const useUserMode = create<UserModeState>()(
  persist(
    (set) => ({
      mode: "researcher",
      setMode: (mode) => set({ mode }),
    }),
    { name: "pyroverse.userMode" },
  ),
);
