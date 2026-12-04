import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { RunLinks } from "./RunLinks";

const links = () => screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")]);

describe("links from a saved run", () => {
  it("opens pyrolysis, gasification and flowsheet runs in the report, the Digital Twin and the balance audit", () => {
    render(<RunLinks id="abc" kind="pyrolysis" />, { wrapper: MemoryRouter });
    expect(links()).toEqual([
      ["Report", "/reports?run=abc"],
      ["Twin", "/twin?run=abc"],
      ["Audit", "/calculations?run=abc"],
    ]);
  });

  it("reloads a biomass run's inputs; the twin and audit do not apply to it", () => {
    render(<RunLinks id="b1" kind="biomass_characterization" arrow />, { wrapper: MemoryRouter });
    expect(links()).toEqual([
      ["Open report →", "/reports?run=b1"],
      ["Load →", "/biomass?run=b1"],
    ]);
  });
});
