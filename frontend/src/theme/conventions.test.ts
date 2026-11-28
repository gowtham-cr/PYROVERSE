/** Enforces the content rules in docs/design/README.md across UI source files. */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === "test" ? [] : files(p);
    return /\.(tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("design conventions", () => {
  const sources = files(SRC).map((p) => ({ path: relative(SRC, p), text: readFileSync(p, "utf8") }));

  it("finds the UI source files", () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it("never forces capitals with CSS or toUpperCase (sentence case rule)", () => {
    const offenders = sources
      .filter(({ text }) => /\buppercase\b|text-transform:\s*uppercase|\.toUpperCase\(/.test(text))
      .map((s) => s.path);
    expect(offenders).toEqual([]);
  });
});
