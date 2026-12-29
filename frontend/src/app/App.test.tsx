import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUserMode } from "../stores/userMode";
import { HEALTHY, mockApi } from "../test/fetchMock";
import { routes } from "./App";

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const OVERVIEW = { total_runs: 3, runs_by_kind: { biomass_characterization: 3 }, latest_run: null };

describe("application shell and dashboard", () => {
  beforeEach(() => {
    useUserMode.setState({ mode: "researcher" });
    mockApi({
      "GET /api/v1/health": HEALTHY,
      "GET /api/v1/overview": OVERVIEW,
      "GET /api/v1/runs": [],
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("navigation lists every module with its status", () => {
    renderAt("/");
    const nav = screen.getByRole("navigation", { name: "Modules" });
    for (const name of ["Dashboard", "Biomass", "Pyrolysis", "Gasification", "Digital Twin", "Scenario comparison", "Reports", "Run history"]) {
      expect(within(nav).getByRole("link", { name: new RegExp(name) })).toBeInTheDocument();
    }
  });

  it("dashboard shows the recorded run count from the API", async () => {
    renderAt("/");
    expect(await screen.findByText("3")).toBeInTheDocument();
    expect(await screen.findByText("No runs recorded")).toBeInTheDocument();
    expect(screen.getAllByText(/code abc123/).length).toBeGreaterThan(0);
  });

  it("an unknown address shows a not-found page inside the shell", () => {
    renderAt("/no-such-page");
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Modules" })).toBeInTheDocument();
  });

  it("the navigation drawer toggles and closes after navigating", async () => {
    renderAt("/no-such-page");
    const toggle = screen.getByRole("button", { name: "Module navigation" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(within(screen.getByRole("navigation", { name: "Modules" })).getByRole("link", { name: /Dashboard/ }));
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "false"));
  });

  it("model registry lists the registered ML baselines", async () => {
    renderAt("/");
    await screen.findByText("3");
    expect(screen.getByText(/ml\.hhv_ultimate\.baseline, ml\.hhv_proximate\.baseline/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Baseline trained" })).toHaveAttribute("href", "/ai");
    expect(screen.queryByText("None registered")).not.toBeInTheDocument();
  });

  it("reports an unreachable API instead of showing fake status", async () => {
    mockApi({ "GET /api/v1/health": { status: 502, json: {} } as never });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 502 })));
    renderAt("/");
    expect(await screen.findByRole("alert")).toHaveTextContent("API unreachable");
  });

  it("user mode changes the detail shown, not the data", async () => {
    renderAt("/");
    await screen.findByText("3");
    expect(screen.queryByText(/In a downdraft gasifier/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: "Student" }));
    await waitFor(() => expect(screen.getByText(/In a downdraft gasifier/)).toBeInTheDocument());
    expect(screen.getByText("3")).toBeInTheDocument();
  });

  it("run actions stay disabled with a stated reason until the inputs are complete", () => {
    renderAt("/gasification");
    expect(screen.getByRole("button", { name: /Run equilibrium/ })).toBeDisabled();
    expect(screen.getAllByText(/Select a characterized feedstock/).length).toBeGreaterThan(0);
  });

  it("pyrolysis inputs are validated", async () => {
    renderAt("/pyrolysis");
    const final = screen.getByRole("spinbutton", { name: /Final temperature/ });
    fireEvent.change(final, { target: { value: "10" } });
    expect(await screen.findByText("Must exceed the initial temperature")).toBeInTheDocument();
    fireEvent.change(screen.getByRole("spinbutton", { name: /Heating rate/ }), { target: { value: "0" } });
    expect(await screen.findByText("Must be greater than 0 K/min")).toBeInTheDocument();
  });
});
