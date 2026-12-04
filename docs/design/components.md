# Component guidelines

Code: `frontend/src/components/ui/`. Each guideline follows the same structure: overview, tokens, anatomy and variants, states and interactions, accessibility, content, anti-patterns.

---

## Button (`Button.tsx`)

**Overview.** Triggers an action. Use for commands (save, run, reset). Do not use for navigation; use a link.

**Tokens.** `accent`, `accent-strong`, `text-on-accent`, `--shadow-glow` (primary: blue gradient fill that glows); `raised`, `border-strong`, `accent-2`, `--shadow-glow-soft` (secondary); `text-secondary`, `raised`, `inset` (ghost); `--radius-md`; `--duration-fast`.

**Anatomy and variants.** Container, optional leading icon (replaced by a spinner while loading), label. Variants: primary (one per view), secondary, ghost. Sizes: `sm` 28 px, `md` 32 px high.

**States.**

| State | Behaviour |
|---|---|
| Default | Variant colours |
| Hover | Primary lightens to `accent-strong`; secondary border and text turn cyan with a soft glow; ghost gains a `raised` fill (enabled only) |
| Focus-visible | Global cyan outline |
| Active | Pressed: 1 px downward shift, darker fill, glow off |
| Disabled | Neutral fill, `not-allowed` cursor |
| Loading | Spinner replaces icon, `aria-busy="true"`, disabled |

**Accessibility.** Native `<button type="button">`. Unavailable actions use `UnavailableAction`, which links the visible reason with `aria-describedby`.

**Content.** Sentence-case verb phrase, at most three words ("Save run", "Print / save PDF").

**Anti-patterns.**
- A disabled button with no visible reason: users cannot tell whether it is broken. Use `UnavailableAction`.
- Two primary buttons in one view: it dilutes the main action.

---

## Fields (`Fields.tsx`: `NumberField`, `TextField`, `SelectField`, `RangeField`)

**Overview.** Enter or choose a value. `NumberField` keeps the raw text so users can type freely; an empty field means "not reported" and is never filled in with an estimate.

**Tokens.** `inset` (recessed input fill with an inner shadow), `border-strong` (outline), `accent-2` and `--shadow-glow-soft` (focus), `error`, `text-secondary` (label, hint, unit), `--font-mono` for values, `--radius-md`.

**Anatomy.** Label (left) with unit (right), input, then either an error message or a hint below. `RangeField` adds a slider before a numeric input; slider limits are interface ranges, not model limits.

**States.**

| State | Behaviour |
|---|---|
| Default | `border-strong` at 50 % opacity |
| Hover | Full `border-strong` (enabled only) |
| Focus | Cyan border plus global focus outline |
| Disabled | 50 % opacity, `not-allowed` cursor |
| Error | `error` border, `aria-invalid="true"`, message with `role="alert"` replaces the hint |
| Empty | Placeholder states the meaning: "not reported" or "by difference" |

**Accessibility.** `<label for>` names every input; errors are linked with `aria-describedby`. The slider has its own accessible name.

**Content.** Label in sentence case; unit in its own slot (never inside the label text); hints are one short sentence.

**Anti-patterns.**
- Pre-filling a measured property with a "typical" value: it fabricates data. Leave it empty.
- Showing the unit only in the placeholder: it disappears once the user types.

---

## Segmented control (`Segmented` in `Fields.tsx`) and detail-level switch

**Overview.** Choose one of two to four mutually exclusive options that are all visible at once (basis, reactor type, gasifying agent).

**Tokens.** `inset` track, `--radius-md`; selected option: translucent `accent` fill with an `accent` rim and soft glow, `accent-strong` text; `text-secondary` and `text-primary`.

**Anatomy.** Group label, track, options.

**States.** Default; hover (text brightens); focus-visible; active (pressed fill); selected (`aria-checked="true"`); disabled options are skipped by the keyboard and shown at 40 % opacity.

**Interactions.** `role="radiogroup"` with roving focus: one Tab stop on the selected option; Left/Up and Right/Down move and select; Home/End jump.

**Accessibility.** The group is labelled with `aria-labelledby`. A disabled option must say why in surrounding text or its option label (e.g. "Updraft fixed bed (later phase)").

**Content.** One or two words per option, sentence case.

**Anti-patterns.**
- More than four options: use a select instead.
- Using it for actions: it is a choice, not a command.

---

## Tabs (`Tabs.tsx`: `Tabs`, `TabPanel`)

**Overview.** Switch between sections of one workspace (proximate / ultimate / properties). Not for navigation between pages.

**Tokens.** `border` divider, glowing `accent` selected underline, `text-primary` and `text-secondary`.

**Anatomy.** Tab list, tabs (label, optional badge), tab panel.

**States.** Default; hover; focus-visible; active (pressed fill); selected (`aria-selected="true"` with an accent underline).

**Interactions.** Automatic activation: arrow keys move focus and select; Home/End jump; only the selected tab is in the Tab order. Tab from the tab list moves into the panel.

**Accessibility.** `role="tablist"` with `aria-label`; each tab has `aria-controls`; each panel has `role="tabpanel"` and `aria-labelledby`.

**Content.** One or two words, sentence case.

**Anti-patterns.**
- Putting required inputs on a hidden tab without any indication: users submit incomplete data. Show what is still required in the status line.

---

## Badge (`Badge.tsx`: `Badge`, `ProvenanceBadge`, `Dot`)

**Overview.** Short, non-interactive status or provenance marker.

**Tokens.** Tone pairs: `accent`, `ok`, `accent-2`, `warn`, `error`, neutral (`border-strong`, `raised`). `--font-mono`, `--radius-sm`.

**Variants.** Tones: accent (live, calculated, in route), ok (pass, saved, healthy), cyan (ML, baseline), warn (model pending, correlation, stale values), error (fail), neutral (input, planned, not in route). `ProvenanceBadge` maps provenance tags to labels: Input, Calc, Calc·Δ (by difference), ML, Hybrid, Exp, Corr.

**States.** Static; no hover or focus. Tooltip text via `title` gives the full meaning.

**Accessibility.** Meaning is carried by text, never by colour alone.

**Content.** One to three words, sentence case.

**Anti-patterns.**
- Making a badge clickable: use a button or link styled as such.
- Using colour alone to show provenance in a table: colour-blind users lose the distinction.

---

## Panel (`Panel.tsx`: `Panel`, `PageHeader`, `EmptyState`)

**Overview.** Groups related content under a titled header with an optional identifier code (e.g. `BIO-R1`) and actions.

**Tokens.** `.panel` glass surface (`panel` fill, blue-tinted `border`, `--shadow-depth`, glowing `accent` corner marks), `.glow-line` header underline, `--radius-lg`. `CodeChip`: `accent` tint, `--radius-sm`, `--font-mono`.

**Anatomy.** Header (`CodeChip`, title, actions, glow line), body. `PageHeader`: `CodeChip`, status, gradient title, description, scan line. `EmptyState`: dashed accent border, title, explanation.

**States.** Static container; empty state when there is no data.

**Accessibility.** Rendered as `<section>` with an `<h2>` title; the page title is the only `<h1>`.

**Content.** Title in sentence case; codes are identifiers and keep their capitals.

**Anti-patterns.**
- Nesting panels inside panels: it adds borders without adding structure.
- An empty panel with no explanation: always use `EmptyState` to say what is missing.

---

## Process flow diagram (`features/process/FlowsheetDiagram.tsx`)

**Overview.** The integrated flowsheet as an industrial digital-twin view: a 3D scene of glass equipment and glowing pipes (`FlowsheetScene.tsx`, three.js through React Three Fiber, loaded lazily), with a 2D SVG schematic (`FlowsheetSchematic.tsx`) as the alternative view and as the fallback when WebGL is missing or the scene fails. Layout, topology and unit descriptions live in `pfd.ts`; values come only from the backend solver.

**Tokens.** `.pfd-viewport` well; `scenePalette()` for the scene (`base`, `panel`, `accent`, `accent-2`, `border-strong`); stream colours by type (solid, vapour, gas, liquid, heat) shared by the 3D pipes, the 2D edges and the legend; `.glass`-free opaque inspector dock (no blur over the canvas); `--radius-lg`.

**Anatomy.** Toolbar (view mode 3D/2D, camera presets iso/plan/elevation in 3D, zoom in/out, reset view, flow animation, stream labels, inspector toggle); honesty badges ("Conceptual layout · not to scale", "Values from the last solve" or "previous solve"); viewport; legend; status line; docked equipment inspector (`PfdInspector.tsx`) with the unit's role, inlets and outlets, and its computed streams and balances.

**States.**

| State | Behaviour |
|---|---|
| In route | Equipment lit (blue glass, steel frame), pipes glow with travelling pulses when animation is on |
| Not in route | Dimmed; no values; the inspector says so |
| No verified model | Ghosted equipment, dashed pipes, "not modelled" on hover or selection |
| Hover | Rim and label brighten; the status line names the unit or stream |
| Selected | Cyan ring and highlight; the inspector shows its details; double-click focuses the camera |
| Focus-visible | Every unit is a labelled button (same accessible name in 3D and 2D) with the global outline |
| No solve yet | Diagram with names only; the inspector asks to solve the flowsheet |
| Stale | Values from the previous solve are flagged |
| Reduced motion | Animation off by default; camera moves jump instead of easing |
| No WebGL | 3D option disabled with its reason; the 2D schematic is shown |

**Interactions.** Drag to orbit (3D) or pan (2D), right-drag to pan (3D), wheel to zoom, click to select, double-click to focus. Toolbar commands carry a sequence number so each press acts once, and a view never replays a command sent before it was mounted.

**Performance.** Rendering is on demand (`frameloop="demand"`) and runs continuously only while flow animation is on and the canvas is on screen (IntersectionObserver). No shadow maps or post-processing; contact shadows are textured planes; device pixel ratio is capped at 1.75; geometry and materials are shared and memoised.

**Accessibility.** Mode switch is a radio group with roving focus; toolbar buttons have names and `aria-pressed`; the status line is `aria-live`; the inspector is a labelled `complementary` region.

**Content.** Equipment tags (R-301) keep their capitals; names in sentence case; every value carries its unit (kg/h, °C, kW).

**Anti-patterns.**
- Showing example flow rates on the diagram before a solve: it fabricates data. Show names only until the solver returns values for this route.
- Animating pulse speed or thickness by flow rate without a stated scale: it implies a quantity the drawing does not measure. Pulses show direction only.
- Drawing an unmodelled unit like a modelled one: users read it as computed. Ghost it and dash its pipes.
