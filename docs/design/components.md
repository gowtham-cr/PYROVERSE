# Component guidelines

Code: `frontend/src/components/ui/`. Each guideline follows the same structure: overview, tokens, anatomy and variants, states and interactions, accessibility, content, anti-patterns.

---

## Button (`Button.tsx`)

**Overview.** Triggers an action. Use for commands (save, run, reset). Do not use for navigation; use a link.

**Tokens.** `accent`, `accent-strong`, `text-on-accent` (primary); `raised`, `border-strong`, `accent-2` (secondary); `text-secondary`, `raised`, `inset` (ghost); `--radius-sm`; `--duration-fast`.

**Anatomy and variants.** Container, optional leading icon (replaced by a spinner while loading), label. Variants: primary (one per view), secondary, ghost. Sizes: `sm` 28 px, `md` 32 px high.

**States.**

| State | Behaviour |
|---|---|
| Default | Variant colours |
| Hover | Primary lightens to `accent-strong`; secondary border and text turn cyan; ghost gains a `raised` fill (enabled only) |
| Focus-visible | Global cyan outline |
| Active | Pressed: 1 px downward shift, darker fill |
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

**Tokens.** `inset` (input fill), `border-strong` (outline), `accent-2` (focus), `error`, `text-secondary` (label, hint, unit), `--font-mono` for values.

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

**Tokens.** `inset` track, `raised` selected fill with an `accent` underline, `text-secondary` and `text-primary`.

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

**Tokens.** `border` divider, `accent` selected underline, `text-primary` and `text-secondary`.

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

**Tokens.** Tone pairs: `accent`, `accent-2`, `warn`, `error`, neutral (`border-strong`, `raised`). `--font-mono`, `--radius-xs`.

**Variants.** Tones: accent (live, calculated, pass), cyan (ML, baseline), warn (model pending, correlation), error (fail), neutral (input, planned). `ProvenanceBadge` maps provenance tags to labels: Input, Calc, Calc·Δ (by difference), ML, Hybrid, Exp, Corr.

**States.** Static; no hover or focus. Tooltip text via `title` gives the full meaning.

**Accessibility.** Meaning is carried by text, never by colour alone.

**Content.** One to three words, sentence case.

**Anti-patterns.**
- Making a badge clickable: use a button or link styled as such.
- Using colour alone to show provenance in a table: colour-blind users lose the distinction.

---

## Panel (`Panel.tsx`: `Panel`, `PageHeader`, `EmptyState`)

**Overview.** Groups related content under a titled header with an optional identifier code (e.g. `BIO-R1`) and actions.

**Tokens.** `panel` fill, `border`, `accent` corner marks, `--radius-sm`.

**Anatomy.** Header (code, title, actions), body. `EmptyState`: dashed border, title, explanation.

**States.** Static container; empty state when there is no data.

**Accessibility.** Rendered as `<section>` with an `<h2>` title; the page title is the only `<h1>`.

**Content.** Title in sentence case; codes are identifiers and keep their capitals.

**Anti-patterns.**
- Nesting panels inside panels: it adds borders without adding structure.
- An empty panel with no explanation: always use `EmptyState` to say what is missing.
