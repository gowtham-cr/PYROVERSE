import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * User roles shape the workspace layout, guidance, and prioritized modules,
 * never the physics. The same inputs produce the exact same verified results in every role.
 */
export const USER_MODES = ["student", "researcher", "engineer"] as const;
export type UserMode = (typeof USER_MODES)[number];

export interface RoleMeta {
  label: string;
  workspaceTitle: string;
  description: string;
  tagline: string;
  primaryPaths: string[];
  capabilities: string[];
}

export const MODE_INFO: Record<UserMode, RoleMeta> = {
  student: {
    label: "Student",
    workspaceTitle: "Student learning workspace",
    description: "Guided defaults, feedstock library exploration, interactive 3D plant, and parameter explanations.",
    tagline: "Learn thermochemical biomass conversion step-by-step with verified physics and clear explanations.",
    primaryPaths: ["/", "/biomass", "/pyrolysis", "/gasification", "/process", "/twin", "/history"],
    capabilities: [
      "Guided biomass characterization & cited feedstock library",
      "Step-by-step pyrolysis and gasification simulations",
      "Process flow visualization and interactive 3D plant",
      "Plain-language engineering parameter explanations & history",
    ],
  },
  researcher: {
    label: "Researcher",
    workspaceTitle: "Scientific research workspace",
    description: "Dataset import, batch validation, experimental vs. simulated benchmarks, ML metrics, and DOI provenance.",
    tagline: "Import experimental datasets, benchmark equilibrium models against literature, and trace full provenance.",
    primaryPaths: ["/", "/workflow", "/research", "/biomass", "/ai", "/scenarios", "/twin", "/reports", "/history"],
    capabilities: [
      "CSV/Excel dataset import with automatic column mapping & 50,000-row batch validation",
      "Experimental vs. simulated gasification validation (Gil et al. 2022, Zenodo 7358117)",
      "Trained ML model cards, conformal intervals, sensitivity sweeps & NSGA-II studies",
      "Dataset SHA-256 provenance, DOI citations & PDF/Excel/CSV research exports",
    ],
  },
  engineer: {
    label: "Engineer",
    workspaceTitle: "Process engineering workspace",
    description: "Flowsheet configuration, reactor operating management, M5 balances, Pareto optimization, and 3D Digital Twin.",
    tagline: "Configure integrated pyrolysis–gasification flowsheets, verify balances, and optimize operating points.",
    primaryPaths: ["/", "/process", "/pyrolysis", "/gasification", "/calculations", "/twin", "/scenarios", "/workflow", "/reports", "/history"],
    capabilities: [
      "Integrated process flowsheets (Routes A–D) & stream tables",
      "Pyrolysis and gasification reactor operating parameter management",
      "M5 mass, elemental (C/H/O/N/S/ash), and energy balance audits + anomaly checks",
      "NSGA-II Pareto optimization, 3D Digital Twin & engineering calculation reports",
    ],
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

export interface WorkspaceProfile {
  name: string;
  organization: string;
  signedIn: boolean;
}

interface UserModeState {
  mode: UserMode;
  profile: WorkspaceProfile;
  setMode: (mode: UserMode) => void;
  signIn: (name: string, organization: string, mode: UserMode) => void;
  signOut: () => void;
}

const DEFAULT_PROFILE: WorkspaceProfile = {
  name: "",
  organization: "",
  signedIn: false,
};

export const useUserMode = create<UserModeState>()(
  persist(
    (set) => ({
      mode: "researcher",
      profile: DEFAULT_PROFILE,
      setMode: (mode) => set({ mode }),
      signIn: (name, organization, mode) =>
        set({
          mode,
          profile: {
            name: name.trim() || `${MODE_INFO[mode].label} user`,
            organization: organization.trim(),
            signedIn: true,
          },
        }),
      signOut: () => set({ profile: DEFAULT_PROFILE }),
    }),
    { name: "pyroverse.userMode" },
  ),
);
