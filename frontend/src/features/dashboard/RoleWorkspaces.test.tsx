import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { routes } from "../../app/App";
import { EngineeringResultHeader } from "../../components/EngineeringResultHeader";
import { useUserMode } from "../../stores/userMode";
import { HEALTHY, mockApi } from "../../test/fetchMock";

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const OVERVIEW = { total_runs: 12, runs_by_kind: { biomass_characterization: 7, gasification: 5 }, latest_run: null };

describe("role-based engineering workspaces", () => {
  beforeEach(() => {
    useUserMode.setState({
      mode: "researcher",
      profile: { name: "", organization: "", signedIn: false },
    });
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/overview": OVERVIEW,
      "GET /api/v1/runs": [],
      "GET /api/v1/workflows": [],
      "GET /api/v1/references": [
        {
          key: "gil2022",
          citation: "Gil et al. (2022), Experimental biomass gasification dataset, Zenodo 7358117.",
          doi: "10.5281/zenodo.7358117",
          url: "https://doi.org/10.5281/zenodo.7358117",
          notes: "30 experimental air-steam gasification runs",
          created_at: "2026-01-01T00:00:00Z",
        },
      ],
      "GET /api/v1/feedstocks": {
        records: [
          {
            id: "pine-wood",
            label: "Pine wood",
            feedstock_type: "wood",
            location: "Table 1",
            basis_note: "db",
            check: { passes: true, proximate_total: 100, ultimate_total: 100 },
            reference: { key: "phyllis2", citation: "Phyllis2" },
            reported: {},
          },
        ],
      },
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("renders distinct Student, Researcher, and Engineer dashboards over the same backend run count", async () => {
    renderAt("/");
    expect(await screen.findByText("12")).toBeInTheDocument();
    expect(screen.getByTestId("researcher-dashboard")).toBeInTheDocument();
    expect(screen.queryByTestId("student-dashboard")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Student" }));
    await waitFor(() => expect(screen.getByTestId("student-dashboard")).toBeInTheDocument());
    expect(screen.getByText("Guided thermochemical learning pathway")).toBeInTheDocument();
    expect(screen.getByText("12")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Engineer" }));
    await waitFor(() => expect(screen.getByTestId("engineer-dashboard")).toBeInTheDocument());
    expect(screen.getByText("12")).toBeInTheDocument();
  });

  it("allows role selection and local profile sign-in on /role and routes into the chosen workspace", async () => {
    renderAt("/role");
    expect(screen.getByRole("heading", { name: /Workspace sign-in & role selection/i })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/Full name/i), { target: { value: "Dr. Meera Patel" } });
    fireEvent.change(screen.getByLabelText(/Institution or company/i), { target: { value: "Energy Lab" } });
    fireEvent.click(screen.getByRole("radio", { name: /^Engineer/i }));
    fireEvent.click(screen.getByRole("button", { name: /Enter /i }));

    await waitFor(() => expect(screen.getByTestId("engineer-dashboard")).toBeInTheDocument());
    expect(screen.getAllByText(/Dr\. Meera Patel/).length).toBeGreaterThan(0);
    expect(useUserMode.getState().mode).toBe("engineer");
  });

  it("EngineeringResultHeader shows model ID, closure badges, provenance key, and toggles equations", () => {
    render(
      <EngineeringResultHeader
        modelName="0-D thermodynamic Gibbs equilibrium gasifier"
        modelId="gasification.equilibrium.gibbs_0d"
        modelVersion="1.0.0"
        massClosure={{ status: "pass", detail: "residual 1.2e-15 kg/kg" }}
        energyClosure={{ status: "pass", detail: "Q = -1.45 MJ/kg" }}
        warningCount={0}
        equations={["min G(n) subject to A·n = b"]}
        assumptions={["Ideal gas phase"]}
        limitations={["0-D equilibrium neglects tar kinetics"]}
      />,
    );

    expect(screen.getByTestId("engineering-result-header")).toBeInTheDocument();
    expect(screen.getByText(/gasification\.equilibrium\.gibbs_0d · v1\.0\.0/)).toBeInTheDocument();
    expect(screen.getByText(/Mass: Closed/)).toBeInTheDocument();
    expect(screen.getByText(/Energy: Closed/)).toBeInTheDocument();
    expect(screen.getByText("0 warnings")).toBeInTheDocument();
    expect(screen.queryByText("min G(n) subject to A·n = b")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Equations & assumptions/i }));
    expect(screen.getByText("min G(n) subject to A·n = b")).toBeInTheDocument();
    expect(screen.getByText("0-D equilibrium neglects tar kinetics")).toBeInTheDocument();
  });
});
