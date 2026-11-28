import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./Button";
import { Segmented } from "./Fields";
import { TabPanel, Tabs } from "./Tabs";

function SegmentedHarness() {
  const [v, setV] = useState<"a" | "b" | "c">("a");
  return (
    <Segmented
      label="Choice"
      value={v}
      onChange={setV}
      options={[
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta", disabled: true },
        { value: "c", label: "Gamma" },
      ]}
    />
  );
}

function TabsHarness() {
  const [t, setT] = useState<"x" | "y">("x");
  return (
    <>
      <Tabs id="t" label="Sections" value={t} onChange={setT} tabs={[{ value: "x", label: "First" }, { value: "y", label: "Second" }]} />
      <TabPanel id="t" value={t}>
        panel {t}
      </TabPanel>
    </>
  );
}

describe("Button states", () => {
  it("loading disables the button and sets aria-busy", () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save run
      </Button>,
    );
    const b = screen.getByRole("button", { name: "Save run" });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("aria-busy", "true");
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe("Segmented keyboard support", () => {
  it("has a single tab stop on the selected option", () => {
    render(<SegmentedHarness />);
    expect(screen.getByRole("radio", { name: "Alpha" })).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: "Gamma" })).toHaveAttribute("tabindex", "-1");
  });

  it("arrow keys select the next enabled option and move focus", () => {
    render(<SegmentedHarness />);
    fireEvent.keyDown(screen.getByRole("radio", { name: "Alpha" }), { key: "ArrowRight" });
    const gamma = screen.getByRole("radio", { name: "Gamma" });
    expect(gamma).toHaveAttribute("aria-checked", "true");
    expect(gamma).toHaveFocus();
    fireEvent.keyDown(gamma, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Alpha" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("Tabs", () => {
  it("links tabs and panels and switches with arrow keys", () => {
    render(<TabsHarness />);
    const first = screen.getByRole("tab", { name: "First" });
    const panel = screen.getByRole("tabpanel");
    expect(first).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toHaveAttribute("aria-labelledby", first.id);
    fireEvent.keyDown(first, { key: "End" });
    expect(screen.getByRole("tab", { name: "Second" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("panel y");
  });
});
