# PYROVERSE design system

Dark industrial engineering interface. The visual language is our own (decision A-10). The documentation practices below (sentence case, a complete state list per component, a fixed guideline structure, a definition of done) were adopted from a third-party design-profile template on 2026-11-28; none of that product's colours, fonts or shapes are used.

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
| Accent and status | `accent` (emerald), `accent-strong`, `accent-2` (cyan), `warn`, `error` |
| Process zones | `zone-drying`, `zone-pyrolysis`, `zone-oxidation`, `zone-reduction` — identity colours, never temperature |
| Shape | `--radius-xs` 1px, `--radius-sm` 2px, `--radius-md` 3px |
| Type | `--font-sans` (Inter), `--font-mono` (JetBrains Mono, tabular numerals via `.num`) |
| Motion | `--duration-fast` 140 ms, `--duration-base` 200 ms, `--ease-out-soft`; all motion off under `prefers-reduced-motion` |

Charts use the separate data palette in `frontend/src/charts/echarts.ts` (Okabe–Ito based, colour-blind safe) with fixed colours per composition component.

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
