import { useState } from "react";
import { ModuleStatusBadge } from "../../components/StatusBadge";
import { Badge } from "../../components/ui/Badge";
import { PageHeader, Panel } from "../../components/ui/Panel";

type StreamType = "solid" | "vapour" | "gas" | "liquid" | "heat";

const STREAM_COLOR: Record<StreamType, string> = {
  solid: "#E69F00",
  vapour: "#CC79A7",
  gas: "#22d3ee",
  liquid: "#56B4E9",
  heat: "#f59e0b",
};

interface Unit {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  module?: string;
  inlets: { name: string; type: StreamType; from: string }[];
  outlets: { name: string; type: StreamType; to: string }[];
}

const UNITS: Unit[] = [
  { id: "F-101", name: "Biomass feeder", x: 20, y: 150, w: 110, inlets: [{ name: "Biomass", type: "solid", from: "Feedstock (characterization run)" }], outlets: [{ name: "Biomass", type: "solid", to: "R-201" }] },
  {
    id: "R-201", name: "Pyrolyzer", x: 180, y: 150, w: 110, module: "M2",
    inlets: [{ name: "Biomass", type: "solid", from: "F-101" }, { name: "Process heat", type: "heat", from: "B-401" }],
    outlets: [{ name: "Char + vapours + gas", type: "vapour", to: "S-202" }],
  },
  {
    id: "S-202", name: "Char/vapour separator", x: 340, y: 150, w: 130,
    inlets: [{ name: "Char + vapours + gas", type: "vapour", from: "R-201" }],
    outlets: [{ name: "Char", type: "solid", to: "R-301" }, { name: "Vapours + gas", type: "vapour", to: "E-203" }],
  },
  {
    id: "E-203", name: "Condenser", x: 520, y: 60, w: 110,
    inlets: [{ name: "Vapours + gas", type: "vapour", from: "S-202" }],
    outlets: [{ name: "Bio-oil", type: "liquid", to: "T-204" }, { name: "Non-condensable gas", type: "gas", to: "B-401" }],
  },
  { id: "T-204", name: "Bio-oil collector", x: 690, y: 20, w: 120, inlets: [{ name: "Bio-oil", type: "liquid", from: "E-203" }], outlets: [] },
  {
    id: "B-401", name: "Combustor / heat recovery", x: 680, y: 110, w: 150,
    inlets: [{ name: "Non-condensable gas", type: "gas", from: "E-203" }, { name: "Combustion air", type: "gas", from: "Ambient" }],
    outlets: [{ name: "Process heat", type: "heat", to: "R-201" }, { name: "Flue gas", type: "gas", to: "Stack" }],
  },
  {
    id: "R-301", name: "Downdraft gasifier", x: 520, y: 250, w: 130, module: "M4",
    inlets: [{ name: "Char", type: "solid", from: "S-202" }, { name: "Gasifying agent", type: "gas", from: "Air / O₂ / steam supply" }],
    outlets: [{ name: "Syngas", type: "gas", to: "Product gas" }, { name: "Ash + residual char", type: "solid", to: "Ash collection" }],
  },
];

const EDGES: { d: string; type: StreamType; label?: string; lx?: number; ly?: number }[] = [
  { d: "M130 172 H180", type: "solid" },
  { d: "M290 172 H340", type: "vapour" },
  { d: "M405 150 V82 H520", type: "vapour", label: "vapours + gas", lx: 412, ly: 76 },
  { d: "M405 194 V272 H520", type: "solid", label: "char", lx: 412, ly: 266 },
  { d: "M630 70 H660 V42 H690", type: "liquid", label: "bio-oil", lx: 636, ly: 36 },
  { d: "M630 94 H660 V132 H680", type: "gas", label: "NCG", lx: 636, ly: 126 },
  { d: "M755 154 V210 H235 V194", type: "heat", label: "process heat (planned heat integration)", lx: 300, ly: 222 },
  { d: "M650 272 H770", type: "gas", label: "syngas", lx: 690, ly: 266 },
  { d: "M585 294 V330", type: "solid", label: "ash", lx: 592, ly: 326 },
  { d: "M480 300 H520", type: "gas", label: "agent", lx: 470, ly: 318 },
];

export function ProcessPage() {
  const [sel, setSel] = useState<string>("R-301");
  const unit = UNITS.find((u) => u.id === sel)!;
  return (
    <div>
      <PageHeader
        code="PRC-02 · M3"
        title="Integrated process configuration"
        description="Default pyrolysis–gasification topology. Select a unit to see which streams enter and leave it. Editable routing and the flowsheet solver (stream balances, heat-recovery loops) arrive in M3."
        status={<ModuleStatusBadge status="planned" milestone="M3" />}
      />
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_340px]">
        <Panel code="PFD-01" title="Process flow diagram — default template" actions={<Badge>Read-only</Badge>}>
          <svg viewBox="0 0 840 350" className="w-full" role="group" aria-label="Process flow diagram">
            <defs>
              {Object.entries(STREAM_COLOR).map(([t, c]) => (
                <marker key={t} id={`a-${t}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" fill={c} />
                </marker>
              ))}
            </defs>
            {EDGES.map((e, i) => (
              <g key={i}>
                <path d={e.d} fill="none" stroke={STREAM_COLOR[e.type]} strokeWidth="1.4" strokeDasharray={e.type === "heat" ? "5 4" : undefined} markerEnd={`url(#a-${e.type})`} />
                {e.label && (
                  <text x={e.lx} y={e.ly} fontSize="9.5" fill={STREAM_COLOR[e.type]} className="num">
                    {e.label}
                  </text>
                )}
              </g>
            ))}
            {UNITS.map((u) => {
              const active = u.id === sel;
              return (
                <g
                  key={u.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={active}
                  aria-label={`${u.id} ${u.name}`}
                  onClick={() => setSel(u.id)}
                  onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSel(u.id)}
                  className="cursor-pointer outline-none"
                >
                  <rect x={u.x} y={u.y} width={u.w} height="44" rx="2" fill={active ? "#111a29" : "#0a101b"} stroke={active ? "var(--color-accent)" : "#64748b"} strokeOpacity={active ? 1 : 0.6} />
                  <text x={u.x + 8} y={u.y + 16} fontSize="10" className="num" fill="var(--color-accent)">
                    {u.id}
                  </text>
                  <text x={u.x + 8} y={u.y + 32} fontSize="11" fill="#e8eef6">
                    {u.name}
                  </text>
                  {u.module && (
                    <text x={u.x + u.w - 6} y={u.y + 16} fontSize="9" textAnchor="end" className="num" fill="#94a3b8">
                      {u.module}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          <div className="mt-3 flex flex-wrap gap-4 border-t border-border pt-3 text-[11px] text-text-secondary">
            {Object.entries(STREAM_COLOR).map(([t, c]) => (
              <span key={t} className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-5" style={{ background: c }} />
                {t}
              </span>
            ))}
          </div>
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel code={unit.id} title={unit.name}>
            <h3 className="label mb-2">Inlets</h3>
            <ul className="mb-4 flex flex-col gap-1.5 text-[12.5px]">
              {unit.inlets.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-4" style={{ background: STREAM_COLOR[s.type] }} />
                  <span className="flex-1">{s.name}</span>
                  <span className="num text-[11px] text-text-secondary">from {s.from}</span>
                </li>
              ))}
            </ul>
            <h3 className="label mb-2">Outlets</h3>
            <ul className="flex flex-col gap-1.5 text-[12.5px]">
              {unit.outlets.length === 0 && <li className="text-text-secondary">Product collection (terminal unit)</li>}
              {unit.outlets.map((s) => (
                <li key={s.name} className="flex items-center gap-2">
                  <span className="inline-block h-0.5 w-4" style={{ background: STREAM_COLOR[s.type] }} />
                  <span className="flex-1">{s.name}</span>
                  <span className="num text-[11px] text-text-secondary">to {s.to}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel code="PRC-N" title="Routing options (M3)">
            <ul className="flex list-disc flex-col gap-1.5 pl-4 text-[12px] text-text-secondary">
              <li>Pyrolysis vapours to a reformer instead of the condenser.</li>
              <li>Raw biomass fed directly to the gasifier (bypassing pyrolysis).</li>
              <li>Steam addition and heat-recovery exchangers.</li>
              <li>Configurable product collection points.</li>
            </ul>
            <p className="mt-3 text-[11px] text-text-secondary">
              Streams are typed: the solver will reject physically invalid connections and report element, mass and energy
              closure for every unit.
            </p>
          </Panel>
        </div>
      </div>
    </div>
  );
}
