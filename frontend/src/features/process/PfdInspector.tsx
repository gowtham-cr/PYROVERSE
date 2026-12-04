/**
 * Equipment and stream inspector for the process flow diagram: what the selected unit or line is, how it connects,
 * and what the last solve computed for it. Nothing is shown for units or streams the solve did not compute.
 */
import type { ReactNode } from "react";
import type { FlowsheetOut } from "../../api/client";
import { Badge } from "../../components/ui/Badge";
import { CodeChip } from "../../components/ui/Panel";
import { fmt } from "../../components/ui/Readout";
import { type Route, ROUTE_UNITS } from "./flowsheetModel";
import { type PfdTarget, pipeById, pipeInRoute, pipeStream, STREAM_COLOR, UNIT_ROLE, unitById, unitResult } from "./pfd";

type SolvedStream = FlowsheetOut["streams"][number];

const sci = (v: number | null | undefined) => (v === null || v === undefined ? "—" : v.toExponential(1));

function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="inline-block h-0.5 w-4 shrink-0 rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />;
}

function StreamRows({ title, streams }: { title: string; streams: SolvedStream[] }) {
  if (streams.length === 0) return null;
  return (
    <>
      <tr>
        <th colSpan={4} className="label pt-2 pb-1 text-left font-normal">
          {title}
        </th>
      </tr>
      {streams.map((s) => (
        <tr key={s.id} className="border-t border-border/70 align-top">
          <td className="py-1 pr-2">
            <span className="num text-accent">{s.id}</span> <span className="text-text-secondary">{s.name}</span>
          </td>
          <td className="num py-1 text-right whitespace-nowrap">{fmt(s.mass_kg_h, 2)}</td>
          <td className="num py-1 pl-2 text-right whitespace-nowrap">{fmt(s.temperature_c, 1)}</td>
          <td className="num py-1 pl-2 text-right whitespace-nowrap">{s.energy_kw === null ? <span className="text-warn">—</span> : fmt(s.energy_kw, 1)}</td>
        </tr>
      ))}
    </>
  );
}

function StreamTable({ inlets, outlets }: { inlets: SolvedStream[]; outlets: SolvedStream[] }) {
  return (
    <table className="w-full text-[11.5px]">
      <thead>
        <tr className="label">
          <th className="pb-1 text-left font-normal">Stream</th>
          <th className="pb-1 text-right font-normal">kg/h</th>
          <th className="pb-1 pl-2 text-right font-normal">°C</th>
          <th className="pb-1 pl-2 text-right font-normal">kW</th>
        </tr>
      </thead>
      <tbody>
        <StreamRows title="Inlets" streams={inlets} />
        <StreamRows title="Outlets" streams={outlets} />
      </tbody>
    </table>
  );
}

function Computed({ children, stale }: { children: ReactNode; stale: boolean }) {
  return (
    <section className="mt-4 rounded-md border border-accent/20 bg-accent/[0.04] p-3" aria-label="Computed in the last solve">
      <h3 className="label mb-2 flex items-center gap-2 !text-text-primary">
        Computed in the last solve {stale && <Badge tone="warn">inputs changed</Badge>}
      </h3>
      {children}
    </section>
  );
}

function UnitDetails({ id, route, values, stale }: { id: string; route: Route; values: FlowsheetOut | null; stale: boolean }) {
  const u = unitById(id)!;
  const inRoute = ROUTE_UNITS[route].includes(u.id);
  const res = inRoute ? unitResult(values, u.id) : null;
  return (
    <div data-testid="pfd-inspector">
      <div className="mb-3 flex flex-wrap gap-1.5">
        {u.modelled ? <Badge tone="accent">{u.module ? `Model ${u.module}` : "Modelled"}</Badge> : <Badge tone="warn">No verified model</Badge>}
        <Badge tone={inRoute ? "cyan" : "neutral"}>{inRoute ? `In route ${route}` : `Not in route ${route}`}</Badge>
      </div>
      <p className="mb-4 text-[12px] leading-relaxed text-text-secondary">{UNIT_ROLE[u.id]}</p>
      {!u.modelled && <p className="mb-3 text-[12px] text-warn">No verified model yet: not part of any v1 route.</p>}
      <h3 className="label mb-2">Inlets</h3>
      <ul className="mb-4 flex flex-col gap-1.5 text-[12.5px]">
        {u.inlets.map((s) => (
          <li key={s.name} className="flex items-center gap-2">
            <Swatch color={STREAM_COLOR[s.type]} />
            <span className="flex-1">{s.name}</span>
            <span className="num text-right text-[11px] text-text-secondary">from {s.from}</span>
          </li>
        ))}
      </ul>
      <h3 className="label mb-2">Outlets</h3>
      <ul className="flex flex-col gap-1.5 text-[12.5px]">
        {u.outlets.length === 0 && <li className="text-text-secondary">Product collection (terminal unit)</li>}
        {u.outlets.map((s) => (
          <li key={s.name} className="flex items-center gap-2">
            <Swatch color={STREAM_COLOR[s.type]} />
            <span className="flex-1">{s.name}</span>
            <span className="num text-right text-[11px] text-text-secondary">to {s.to}</span>
          </li>
        ))}
      </ul>
      {u.modelled && !inRoute && <p className="mt-4 text-[12px] text-text-secondary">Not part of route {route}: nothing is computed for this unit.</p>}
      {u.modelled && inRoute && !values && <p className="mt-4 text-[12px] text-text-secondary">Solve the flowsheet to see this unit's computed streams and balances.</p>}
      {res && (
        <Computed stale={stale}>
          {res.unit && (
            <dl className="mb-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
              <dt className="text-text-secondary">Heat duty (supplied +)</dt>
              <dd className="num text-right" title={res.unit.energy_note ?? undefined}>
                {res.unit.heat_kw === null ? <span className="text-text-secondary">unknown</span> : `${fmt(res.unit.heat_kw, 3)} kW`}
              </dd>
              <dt className="text-text-secondary">Mass residual</dt>
              <dd className="num text-right">{sci(res.unit.mass_residual)}</dd>
              <dt className="text-text-secondary">Element residual</dt>
              <dd className="num text-right" title={res.unit.element_note ?? undefined}>
                {res.unit.element_residual === null ? <span className="text-text-secondary">n/a</span> : sci(res.unit.element_residual)}
              </dd>
              <dt className="text-text-secondary">Energy residual</dt>
              <dd className="num text-right" title={res.unit.energy_note ?? undefined}>
                {res.unit.energy_residual === null ? <span className="text-text-secondary">n/a</span> : sci(res.unit.energy_residual)}
              </dd>
            </dl>
          )}
          {!res.unit && <p className="mb-2 text-[11.5px] text-text-secondary">Pass-through: the feed stream as computed by the solver.</p>}
          <StreamTable inlets={res.inlets} outlets={res.outlets} />
          {res.unit && <p className="mt-2 text-[11px] text-text-secondary">Relative residuals; n/a: not checkable with the available data (hover for the reason).</p>}
        </Computed>
      )}
    </div>
  );
}

function PipeDetails({ id, route, values, stale }: { id: string; route: Route; values: FlowsheetOut | null; stale: boolean }) {
  const pipe = pipeById(id)!;
  const active = pipeInRoute(pipe, route);
  const s = active ? pipeStream(values, pipe) : undefined;
  return (
    <div data-testid="pfd-inspector">
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Swatch color={STREAM_COLOR[pipe.type]} />
        <Badge>{pipe.type}</Badge>
        {pipe.routes.length === 0 ? <Badge tone="warn">Not modelled</Badge> : <Badge tone={active ? "cyan" : "neutral"}>{active ? `In route ${route}` : `Not in route ${route}`}</Badge>}
      </div>
      <p className="text-[12px] text-text-secondary">
        {pipe.routes.length === 0 ? "Belongs to units without a verified model; the solver computes no stream here." : `Computed by the solver in route${pipe.routes.length > 1 ? "s" : ""} ${pipe.routes.join(", ")}.`}
      </p>
      {active && !values && <p className="mt-3 text-[12px] text-text-secondary">Solve the flowsheet to see this stream's computed values.</p>}
      {s && (
        <Computed stale={stale}>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[12px]">
            <dt className="text-text-secondary">Stream</dt>
            <dd className="text-right">
              <span className="num text-accent">{s.id}</span> {s.name}
            </dd>
            <dt className="text-text-secondary">From → to</dt>
            <dd className="text-right">
              {s.source} → {s.target}
            </dd>
            <dt className="text-text-secondary">Mass flow</dt>
            <dd className="num text-right">{fmt(s.mass_kg_h, 3)} kg/h</dd>
            <dt className="text-text-secondary">Temperature</dt>
            <dd className="num text-right">{fmt(s.temperature_c, 1)} °C</dd>
            <dt className="text-text-secondary">Energy (chemical + sensible)</dt>
            <dd className="num text-right">{s.energy_kw === null ? <span className="text-warn">{s.energy_note ?? "unknown"}</span> : `${fmt(s.energy_kw, 2)} kW`}</dd>
          </dl>
          <h4 className="label mt-3 mb-1">Main components (kg/h)</h4>
          <ul className="num grid grid-cols-2 gap-x-3 text-[11.5px]">
            {Object.entries(s.components_kg_h)
              .filter(([, v]) => v > 1e-9)
              .sort(([, a], [, b]) => b - a)
              .slice(0, 8)
              .map(([k, v]) => (
                <li key={k} className="flex justify-between gap-2">
                  <span className="text-text-secondary">{k}</span>
                  {fmt(v, 3)}
                </li>
              ))}
          </ul>
        </Computed>
      )}
    </div>
  );
}

/** Inspector for the selected unit or line, docked beside the diagram viewport. */
export function PfdInspector({ target, route, result, stale }: { target: PfdTarget; route: Route; result: FlowsheetOut | undefined; stale: boolean }) {
  const values = result && result.route === route ? result : null;
  const pipe = target.kind === "pipe" ? pipeById(target.id) : undefined;
  const u = pipe ? undefined : (unitById(target.id) ?? unitById("R-301")!);
  return (
    <section aria-labelledby="pfd-inspector-title" className="flex min-h-0 flex-1 flex-col">
      <header className="relative flex h-10 shrink-0 items-center gap-2.5 px-4">
        <CodeChip>{pipe ? "LINE" : u!.id}</CodeChip>
        <h2 id="pfd-inspector-title" className="flex-1 truncate text-[12.5px] font-semibold tracking-[0.01em] text-text-primary">
          {pipe ? pipe.label : u!.name}
        </h2>
        <span aria-hidden className="glow-line absolute inset-x-3 bottom-0 opacity-50" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {pipe ? <PipeDetails id={pipe.id} route={route} values={values} stale={stale} /> : <UnitDetails id={u!.id} route={route} values={values} stale={stale} />}
      </div>
    </section>
  );
}
