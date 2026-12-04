# PYROVERSE design system

Dark industrial engineering interface: navy glass surfaces lit in electric blue and cyan. The visual language is our own (decision A-10). The documentation practices below (sentence case, a complete state list per component, a fixed guideline structure, a definition of done) were adopted from a third-party design-profile template on 2026-11-28; none of that product's colours, fonts or shapes are used.

- Source of truth for tokens: [`frontend/src/theme/theme.css`](../../frontend/src/theme/theme.css)
- Component guidelines: [components.md](components.md)
- Contrast is enforced by [`contrast.test.ts`](../../frontend/src/theme/contrast.test.ts); the content rules below by [`conventions.test.ts`](../../frontend/src/theme/conventions.test.ts).

## Principles

1. **Data first.** Numbers, units, bases and provenance are the content; chrome stays quiet.
2. **Honesty is visible.** Every value shows where it came from; unbuilt features say so and never show placeholder numbers.
3. **Dense but legible.** Engineering density with WCAG 2.2 AA contrast and tabular numerals.
4. **Consistency through tokens.** Components reference tokens, never raw colours.

## Tokens

| Group | Tokens (CSS variable `--color-*` unless noted) |
|---|---|
| Surfaces | `base`, `panel`, `raised`, `inset`, `border`, `border-strong` |
| Text | `text-primary`, `text-secondary`, `text-on-accent` |
| Accent and status | `accent` (electric blue: brand, interactive, selection), `accent-strong`, `accent-2` (cyan: focus, ML, secondary data), `ok` (passed checks, healthy services, saved), `warn`, `error` |
| Process zones | `zone-drying`, `zone-pyrolysis`, `zone-oxidation`, `zone-reduction` — identity colours, never temperature |
| Shape | `--radius-xs` 1px, `--radius-sm` 2px (chips, badges), `--radius-md` 3px (controls, inline boxes), `--radius-lg` 6px (panels, overlays) |
| Depth | `--shadow-depth` (panels, overlays), `--shadow-glow` (primary action), `--shadow-glow-soft` (hover, focus) |
| Type | `--font-sans` (Inter), `--font-mono` (JetBrains Mono, tabular numerals via `.num`) |
| Motion | `--duration-fast` 140 ms, `--duration-base` 200 ms, `--ease-out-soft`; all motion off under `prefers-reduced-motion` |

Surface utilities in `theme.css`:

| Class | Use |
|---|---|
| `.panel` | Every `Panel`: translucent navy, lit top edge, blue rim, depth shadow, corner marks. No backdrop blur (the page behind is static). |
| `.glass` | Overlays drawn over moving content (3D viewports): frosted, with backdrop blur. Use sparingly; blur costs GPU memory. |
| `.glow-line`, `.scanline` | Hairline separators lit from the centre (panel headers, page header). |
| `.pfd-viewport` | The navy well behind the process flow diagram (3D and 2D). |
| `.flow-dash` | Dashes travelling along a line in the process direction (off under reduced motion). |

Charts use the separate data palette in `frontend/src/charts/echarts.ts` (Okabe–Ito based, colour-blind safe) with fixed colours per composition component. Chart chrome (axes, grid, labels, reference lines) comes from `CHART_CHROME` in `frontend/src/charts/chrome.ts`, which mirrors the surface and text tokens; ECharts cannot read CSS variables.

3D scenes (process flow diagram, Digital Twin) take their colours from `scenePalette()` in `frontend/src/theme/tokens.ts`, which reads the CSS variables at runtime, so `theme.css` stays the single source of truth. Process-zone colours stay identity colours there too.

## Content rules

- **Sentence case everywhere**: headings, labels, buttons, tabs, badges. Capitals only for acronyms (ASTM, ER, HHV), chemical symbols and identifiers (BIO-01, M4). CSS `text-transform: uppercase` and `toUpperCase()` are not used in UI code; a test enforces this.
- Every numeric value shows its unit; compositions also show their basis (ar, db, daf).
- Buttons are verbs ("Save run", "Run equilibrium"). A disabled action always shows why.
- Empty states say what is missing and how to get it; they never show zeros as data.

## Required interaction states

Every interactive component defines: **default, hover, focus-visible, active (pressed), disabled**, and where relevant **loading, error, empty**.

- Focus-visible: 1 px cyan outline with 1 px offset (global rule), at least 3:1 against every surface.
- Hover applies to enabled controls only.
- Loading sets `aria-busy` and disables the control.
- Single-select groups (radio groups, tabs) use roving focus: one Tab stop, arrow keys move and select, Home/End jump.

## Definition of done (per component)

- [ ] Renders in its default state (smoke test).
- [ ] All applicable states implemented and visually checked.
- [ ] Only tokens; no raw colours in the component.
- [ ] Fully operable by keyboard.
- [ ] No contrast, ARIA or focus-order violations.
- [ ] Checked at the smallest (1280 px wide) and largest supported desktop widths.
- [ ] Guideline in [components.md](components.md) with at least one anti-pattern.
