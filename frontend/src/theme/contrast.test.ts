import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, parseColorTokens } from "./contrast";

const css = readFileSync(resolve(__dirname, "theme.css"), "utf8");
const t = parseColorTokens(css);

const SURFACES = ["base", "panel", "raised", "inset"] as const;
const AA_TEXT = 4.5; // WCAG 2.2 SC 1.4.3, normal text
const AA_UI = 3.0; // WCAG 2.2 SC 1.4.11, UI components and graphics

describe("contrast math", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
});

describe("theme tokens", () => {
  it("defines every token the checks use", () => {
    for (const k of [...SURFACES, "text-primary", "text-secondary", "accent", "accent-2", "ok", "warn", "error", "text-on-accent", "border-strong"]) {
      expect(t[k], `--color-${k}`).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("all surfaces are dark (no white panels)", () => {
    for (const s of SURFACES) {
      expect(contrastRatio(t[s]!, "#000000"), s).toBeLessThan(1.6);
    }
  });

  for (const fg of ["text-primary", "text-secondary", "accent", "accent-2", "ok", "warn", "error"] as const) {
    for (const bg of SURFACES) {
      it(`${fg} on ${bg} meets AA for text (>= ${AA_TEXT}:1)`, () => {
        expect(contrastRatio(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(AA_TEXT);
      });
    }
  }

  it("text on accent buttons meets AA", () => {
    expect(contrastRatio(t["text-on-accent"]!, t["accent"]!)).toBeGreaterThanOrEqual(AA_TEXT);
  });

  for (const bg of SURFACES) {
    it(`input outlines (border-strong) on ${bg} meet AA for UI components (>= ${AA_UI}:1)`, () => {
      // Decorative dividers (--color-border) are exempt; anything a user must
      // locate to operate (inputs, toggles) uses border-strong.
      expect(contrastRatio(t["border-strong"]!, t[bg]!)).toBeGreaterThanOrEqual(AA_UI);
    });
  }
});
