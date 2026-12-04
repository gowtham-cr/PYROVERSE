import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuditOut, EngineStreamOut, OperationOut, UnitBalanceOut } from "../../api/client";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { buildOperation, EMPTY_OPERATION } from "./calcModel";

const RUN_A = "11111111-1111-1111-1111-111111111111";
const RUN_B = "22222222-2222-2222-2222-222222222222";
const RUNS = [
  { id: RUN_A, kind: "flowsheet", name: "Route A run", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" },
  { id: RUN_B, kind: "pyrolysis", name: "M2 run", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" },
  { id: "33333333-3333-3333-3333-333333333333", kind: "biomass_characterization", name: "Feed", status: "completed", created_at: "2026-11-29T10:00:00Z", model_id: "m", model_version: "1", code_version: "c" },
];
const EL = { C: 40, H: 5, O: 40, N: 0.5, S: 0.1, ash: 1 };

function stream(id: string, name: string, operable: boolean, t = 800): EngineStreamOut {
  return {
    id,
    name,
    source: "R-301",
    target: "Product gas",
    phase: "gas",
    temperature_c: t,
    pressure_kpa: 101.325,
    mass_kg_h: 250,
    components: [],
    elements_kg_h: EL,
    unresolved_kg_h: {},
    closure_kg_h: 0,
    energy_kw: 430.2,
    chemical_kw: 380.1,
    sensible_kw: 50.1,
    energy_missing: [],
    excluded: [],
    reported_energy_kw: 430.2,
    cross_check: 1e-12,
    cross_check_agrees: true,
    gas: { y_wet: { H2: 0.2, H2O: 0.1, N2: 0.7 }, y_dry: { H2: 0.22, N2: 0.78 }, nm3_h_wet: 200, nm3_h_dry: 180, hhv_mj_nm3_dry: 6.5, lhv_mj_nm3_dry: 6.05, dew_point_c: 34.7, dew_point_note: null, molar_mass_g_mol: 24 },
    operable,
    operable_note: operable ? null : "contains tar",
  };
}

function balance(id: string, withElements: boolean): UnitBalanceOut {
  return {
    id,
    name: id === "overall" ? "Process boundary" : "Pyrolyzer (M2 kinetics)",
    inlets: ["S1"],
    outlets: ["S3"],
    heat_kw: 12.3,
    heat_note: "Q: M2",
    adjustments: [],
    mass_in_kg_h: 100,
    mass_out_kg_h: 100,
    closure_kg_h: null,
    mass_residual: 0,
    elements: withElements ? Object.entries(EL).map(([element, v]) => ({ element, in_kg_h: v, out_kg_h: v, residual: 0 })) : null,
    element_residual: withElements ? 0 : null,
    element_note: withElements ? null : "not checkable: composition unknown for char, tar",
    implied: withElements ? null : { side: "outlet", components: { char: 20, tar: 30 }, flows_kg_h: { C: 25, H: 3, O: 21, N: 0.2, S: 0.1, ash: 0 }, negative: [] },
    energy_in_kw: 520,
    energy_out_kw: 532.3,
    energy_residual: 1e-13,
    energy_note: "|E_in + Q + ΣA − E_out| / E_ref",
    passed: true,
  };
}

const AUDIT: AuditOut = {
  model_id: "calc.engine",
  model_version: "1.0.0",
  run_id: RUN_A,
  run_kind: "flowsheet",
  run_name: "Route A run",
  run_code_version: "c",
  code_version: "c",
  feed_name: "Feed",
  route: "A",
  basis_note: null,
  streams: [stream("S2-syngas", "Syngas (equilibrium)", true), stream("S5", "Vapours and gas", false, 375)],
  units: [balance("R-201", false)],
  overall: balance("overall", true),
  reference_energy_kw: 520,
  reproduction: [{ quantity: "S2-syngas mass flow (kg/h)", stored: 250, recomputed: 250, difference: 0, passed: true }],
  reproduced: true,
  checks_passed: true,
  consistent: true,
  notes: { missing: [], estimated: ["S1 organic matter: HHV (correlation estimate)"], user_supplied: ["S5 tar: HHV"], excluded: [] },
  model_warnings: [],
  tolerances: { mass_relative: 1e-8, energy_relative: 1e-6, cross_check_relative: 1e-9, reproduction_relative: 1e-9 },
  assumptions: ["Streams are rebuilt from the run's stored inputs."],
};

const OP: OperationOut = {
  model_id: "calc.engine",
  model_version: "1.0.0",
  operation: "mix_adiabatic",
  label: "Mixer (adiabatic)",
  inlets: [stream("11111111/S2-syngas", "Syngas", true), stream("22222222/S2-syngas", "Syngas", true)],
  outlet: stream("MIX-out", "Mixed gas", true, 561.2),
  heat_kw: 0,
  balance: balance("OP", true),
  method_differences: [],
  reference_energy_kw: 860,
  checks_passed: true,
  warnings: ["Only the water dew point is checked."],
  tolerances: { mass_relative: 1e-8, energy_relative: 1e-6 },
  assumptions: ["Ideal-gas mixture."],
};

function renderAt(path = "/calculations") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("operation request", () => {
  it("needs two streams to mix, one stream and a temperature to heat", () => {
    const src = { run_id: RUN_A, stream_id: "S2-syngas", label: "x" };
    expect(buildOperation({ ...EMPTY_OPERATION, sources: [src] }).ok).toBe(false);
    const mixed = buildOperation({ ...EMPTY_OPERATION, sources: [src, { ...src, run_id: RUN_B }] });
    expect(mixed.ok && mixed.request).toMatchObject({ operation: "mix", outlet_temperature_c: null, outlet_pressure_kpa: null });
    const heat = buildOperation({ ...EMPTY_OPERATION, operation: "heat", sources: [src] });
    expect(!heat.ok && heat.errors.outlet_temperature_c).toBeTruthy();
    const ok = buildOperation({ ...EMPTY_OPERATION, operation: "heat", sources: [src], outlet_temperature_c: "200" });
    expect(ok.ok && ok.request.sources).toEqual([{ run_id: RUN_A, stream_id: "S2-syngas" }]);
  });
});

describe("engineering calculations page", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("audits the run named in the link (?run=) straight away", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/calc/audit": AUDIT });
    renderAt(`/calculations?run=${RUN_A}`);
    await screen.findByTestId("audit-results");
    const audits = fetchMock.mock.calls.filter(([u]) => String(u).includes("calc/audit"));
    expect(audits.map(([, i]) => JSON.parse(String(i!.body)))).toEqual([{ run_id: RUN_A }]);
    await screen.findByRole("option", { name: /Route A run/ });
    expect(screen.getByRole("combobox", { name: /Saved run/ })).toHaveValue(RUN_A);
  });

  it("audits a saved run and shows element balances, flows by difference and property warnings", async () => {
    const fetchMock = mockApi({ "GET /api/v1/health": HEALTHY, "GET /api/v1/runs": RUNS, "POST /api/v1/calc/audit": AUDIT });
    renderAt();
    const select = await screen.findByRole("combobox", { name: /Saved run/ });
    await screen.findByRole("option", { name: /Route A run/ });
    expect(screen.queryByRole("option", { name: /^Feed/ })).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: RUN_A } });
    fireEvent.click(screen.getByRole("button", { name: /Audit balances/ }));
    const results = await screen.findByTestId("audit-results");
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("calc/audit"))!;
    expect(JSON.parse(String(call[1]!.body))).toEqual({ run_id: RUN_A });
    expect(within(results).getByText("Element balance — process boundary")).toBeInTheDocument();
    expect(within(results).getAllByText("Ash (inert)")).toHaveLength(2); // element table and flows by difference
    expect(screen.getByTestId("implied-R-201")).toHaveTextContent("char + tar");
    expect(results).toHaveTextContent("Estimated (correlation)");
    expect(results).toHaveTextContent("User-supplied (not calculated)");
  });

  it("mixes gas streams of saved runs and shows the outlet", async () => {
    const fetchMock = mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "POST /api/v1/calc/audit": AUDIT,
      "POST /api/v1/calc/operations": OP,
    });
    renderAt();
    fireEvent.click(await screen.findByRole("radio", { name: /Stream mixing and enthalpy/ }));
    const runSelect = await screen.findByRole("combobox", { name: /^Run$/ });
    await screen.findAllByRole("option", { name: /Route A run/ });
    for (const id of [RUN_A, RUN_B]) {
      fireEvent.change(runSelect, { target: { value: id } });
      const streamSelect = screen.getByRole("combobox", { name: /Gas stream/ });
      await screen.findByRole("option", { name: /S2-syngas/ });
      expect(screen.queryByRole("option", { name: /^S5/ })).not.toBeInTheDocument(); // tar: not operable
      fireEvent.change(streamSelect, { target: { value: "S2-syngas" } });
      fireEvent.click(screen.getByRole("button", { name: /Add stream/ }));
    }
    fireEvent.click(screen.getByRole("button", { name: /^Calculate$/ }));
    const results = await screen.findByTestId("operation-results");
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("calc/operations"))!;
    expect(JSON.parse(String(call[1]!.body))).toMatchObject({
      operation: "mix",
      sources: [
        { run_id: RUN_A, stream_id: "S2-syngas" },
        { run_id: RUN_B, stream_id: "S2-syngas" },
      ],
      outlet_temperature_c: null,
    });
    expect(results).toHaveTextContent("561.20");
    expect(results).toHaveTextContent("Mixer (adiabatic)");
  });

  it("shows a backend refusal at the field", async () => {
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs": RUNS,
      "POST /api/v1/calc/audit": AUDIT,
      "POST /api/v1/calc/operations": () => ({
        status: 422,
        json: { title: "Validation error", errors: [{ field: "temperature_c", loc: ["body", "temperature_c"], message: "the outlet at 20.00 °C is below its water dew point 34.68 °C" }] },
      }),
    });
    renderAt();
    fireEvent.click(await screen.findByRole("radio", { name: /Stream mixing and enthalpy/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Heat or cool one stream/ }));
    const runSelect = await screen.findByRole("combobox", { name: /^Run$/ });
    await screen.findAllByRole("option", { name: /Route A run/ });
    fireEvent.change(runSelect, { target: { value: RUN_A } });
    await screen.findByRole("option", { name: /S2-syngas/ });
    fireEvent.change(screen.getByRole("combobox", { name: /Gas stream/ }), { target: { value: "S2-syngas" } });
    fireEvent.click(screen.getByRole("button", { name: /Add stream/ }));
    fireEvent.change(screen.getByLabelText(/^Outlet temperature/), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: /^Calculate$/ }));
    await waitFor(() => expect(screen.getAllByText(/below its water dew point/).length).toBeGreaterThan(0));
  });
});
