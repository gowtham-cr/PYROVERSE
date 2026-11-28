import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { HEALTHY, mockApi } from "../../test/fetchMock";
import { buildRequest, EMPTY_FORM } from "./model";

vi.mock("../../charts/Chart", () => ({ Chart: ({ label }: { label: string }) => <div data-testid="chart">{label}</div> }));

const q = (value: number, provenance = "engineering_calculation", basis = "db") => ({
  value,
  unit: "wt%",
  provenance,
  basis,
  source: "astm_d3180",
  assumptions: [],
  warnings: [],
});

const RESULT = {
  model_id: "biomass.characterization.definitional",
  model_version: "1.0.0",
  proximate: {
    ar: { moisture: q(10, "user_input", "ar"), volatile_matter: q(63, "user_input", "ar"), fixed_carbon: q(18, "engineering_calculation", "ar"), ash: q(9, "user_input", "ar") },
    db: { volatile_matter: q(70), fixed_carbon: q(20), ash: q(10) },
    daf: { volatile_matter: q(77.78, "engineering_calculation", "daf"), fixed_carbon: q(22.22, "engineering_calculation", "daf") },
  },
  ultimate: {},
  atomic_ratios: {},
  empirical_formula: null,
  checks: [],
  warnings: [],
  assumptions: ["Fixed carbon calculated by difference."],
  references: { astm_d3180: "ASTM D3180" },
};

function renderBiomass() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: ["/biomass"] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const field = (name: RegExp) => screen.getByRole("spinbutton", { name });

describe("biomass request building", () => {
  it("does not call the backend until required inputs exist", () => {
    const r = buildRequest(EMPTY_FORM);
    expect(r.ok).toBe(false);
  });

  it("sends empty optional fields as null, never as estimates", () => {
    const r = buildRequest({ ...EMPTY_FORM, moisture_ar: "10", volatile_matter: "63", ash: "9" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.request.fixed_carbon).toBeNull();
      expect(r.request.carbon).toBeNull();
      expect(r.request.ultimate_basis).toBeNull();
    }
  });

  it("flags non-numeric input", () => {
    const r = buildRequest({ ...EMPTY_FORM, moisture_ar: "abc", volatile_matter: "63", ash: "9" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.moisture_ar).toBe("Enter a number");
  });
});

describe("biomass workspace", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shows backend results with provenance after inputs are entered", async () => {
    const fetchMock = mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs/full": [],
      "POST /api/v1/biomass/characterize": RESULT,
    });
    renderBiomass();
    fireEvent.change(field(/Moisture/), { target: { value: "10" } });
    fireEvent.change(field(/Volatile matter/), { target: { value: "63" } });
    fireEvent.change(field(/^Ash/), { target: { value: "9" } });
    expect(await screen.findByText("Calculated by backend", {}, { timeout: 2000 })).toBeInTheDocument();
    expect((await screen.findAllByText("70.00")).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Save run/ })).toBeEnabled();
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("characterize"));
    expect(JSON.parse(String(call![1]!.body))).toMatchObject({ moisture_ar: 10, volatile_matter: 63, ash: 9, fixed_carbon: null });
  });

  it("shows backend validation errors at the offending field", async () => {
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/runs/full": [],
      "POST /api/v1/biomass/characterize": () => ({
        status: 422,
        json: {
          title: "Validation failed",
          status: 422,
          detail: "fixed_carbon: proximate analysis sums to 120.000 wt%, outside 100 ± 0.5 wt%",
          request_id: "r1",
          errors: [{ field: "fixed_carbon", loc: ["body", "fixed_carbon"], message: "proximate analysis sums to 120.000 wt%, outside 100 ± 0.5 wt%", type: "characterization_error" }],
        },
      }),
    });
    renderBiomass();
    fireEvent.change(field(/Moisture/), { target: { value: "10" } });
    fireEvent.change(field(/Volatile matter/), { target: { value: "63" } });
    fireEvent.change(field(/Fixed carbon/), { target: { value: "38" } });
    fireEvent.change(field(/^Ash/), { target: { value: "9" } });
    const alerts = await screen.findAllByText(/sums to 120.000 wt%/, {}, { timeout: 2000 });
    expect(alerts.length).toBeGreaterThan(0);
    expect(field(/Fixed carbon/)).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByRole("button", { name: /Save run/ })).toBeDisabled();
  });
});
