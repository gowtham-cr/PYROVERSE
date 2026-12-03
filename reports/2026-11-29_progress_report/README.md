# PYROVERSE progress report — 29 November 2026

**Deliverable:** `PYROVERSE_Progress_Report_2026-11-29.pdf` (A4, 13 pages: cover + 12 content pages).

The report describes the project at commit `7d08cee` (branch `main`, local repository, no remote). Status statements are based on evidence gathered on 29 November 2026: the M0 verification run, the automated test suites (backend 33, physics 23, frontend 57 — all passing) and the installed package versions.

## Figure provenance

| Figure | Type | Source |
|---|---|---|
| 1, 2, 3, 4, 8, 10, 13, 14, 15 | Conceptual / illustrative SVG drawings, labelled as such | `source/assets/diagrams/` (drawn for this report) |
| 5 | Real terminal output, abridged | Captured on the development machine, 29 Nov 2026 |
| 6, 7, 9, 11, 12 | Real application screenshots | Headless Microsoft Edge against the local dev build at `7d08cee`; `source/assets/screenshots/` |

Screenshots that show run data (Figures 6, 7, 11) display **software-verification records with arbitrary values**, not measured feedstock data; the captions say so.

## Rebuilding the PDF

`source/report.html` + `source/styles.css` are the source. `source/build-report.mjs` prints the PDF with Microsoft Edge through `puppeteer-core` (not a project dependency — install it in a scratch folder) and reports any page whose content overflows:

```
node build-report.mjs <path>/source/report.html <out.pdf>
```

## Details requiring confirmation by the team

1. **College logo** — placeholder on the cover; insert the official logo.
2. **USNs** of all four members — blank lines on the cover.
3. **Member name "Amit"** — confirm whether a surname or initial is required.
4. **Guide's designation** (if the department format requires it on the cover).
5. **Feedstock photographs** — Figure 2 uses illustrative drawings; replace with the team's own photographs if wanted.
6. **Editor / Docker Desktop screenshots** — not included (Figure 5 shows the equivalent terminal output); add if the evaluators require them.
7. **Reference details** — compiled from standard bibliographic records without fetching the papers; cross-check volume and page numbers against the originals before submission.
8. **Timeline assumptions** — model specifications for M2 and M4 approved by 2 December, and full-text access to the cited papers (decision D-7).
9. **Status updates** — Supabase, GitHub remote and CI are reported as not connected / not run; update the report if they are set up before submission.
