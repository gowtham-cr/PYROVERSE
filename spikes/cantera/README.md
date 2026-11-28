# Cantera spike — report (M0, decision A-5)

**Result: PASS. Recommendation: adopt Cantera 3.2.0 as the equilibrium engine, with the three usage rules below.**
Date: 2026-11-28. Script: [cantera_spike.py](cantera_spike.py). Raw results: [results/](results/).

## Question
Can Cantera be the thermodynamic-equilibrium engine for the PYROVERSE gasification models: does it install on our platforms, is its thermodynamic data correct against an independent source, does it solve gas + solid-carbon equilibrium reliably, and is it fast enough for optimization?

## Method
- **Independent reference:** NIST-JANAF Thermochemical Tables (Chase 1998), formation enthalpy and Gibbs energy of CO, CO₂, H₂O(g), CH₄, H₂ at 298.15–1200 K, copied unchanged into [reference_data/janaf_selected.csv](reference_data/janaf_selected.csv) with table IDs.
- **Cantera data:** `nasa_gas.yaml` and `nasa_condensed.yaml` (species `C(gr)`), bundled with Cantera.
- **Acceptance criteria (fixed before running):** reaction ΔG° and ΔH° within 2 kJ/mol of JANAF; equilibrium constants recovered from computed compositions within 2 kJ/mol (as RT·|Δln K|); relative element-balance residual below 1e-9; chemical-potential post-check of every equilibrium state below 1e-6 kJ/mol.

| Check | What it tests |
|---|---|
| S1 | Installation and data files |
| S2 | ΔrH°, ΔrG° vs JANAF for water–gas shift, steam reforming, Boudouard, methanation at 500, 800, 1000, 1200 K |
| S3 | Gas-phase equilibrium (CO:H₂O:N₂ = 1:1:1) reproduces the JANAF water–gas-shift constant at 800–1200 K |
| S4 | Gas + graphite equilibrium (numerical test feed, not a specific biomass): element conservation; Boudouard and methanation constants vs JANAF when graphite remains |
| S5 | Solver robustness: 101 temperatures 800–1300 K, across the point where graphite disappears, for each Cantera solver |
| S6 | Runtime per equilibrium call |

## Results

| Environment | S1–S5 | Gas equilibrium | Gas + graphite |
|---|---|---|---|
| Windows 11, Python 3.12.10 | PASS | 0.16 ms/call | 0.31 ms/call |
| Windows 11, Python 3.14.7 | PASS | 0.37 ms/call | 0.69 ms/call |
| Linux container (python:3.12-slim-bookworm), Python 3.12.16 | PASS | 0.07 ms/call | 0.20 ms/call |

- **Thermo vs JANAF:** worst |ΔrG° difference| 0.35 kJ/mol; worst |ΔrH° difference| 1.13 kJ/mol (steam reforming at 1200 K). All within the 2 kJ/mol criterion.
- **Equilibrium constants** recovered from Cantera compositions match JANAF within the criterion at every tested temperature (values in the JSON files).
- **Element conservation:** residuals at machine precision (~1e-16).
- **Solver robustness (101 points):** `gibbs` 0 exceptions; `auto` 0 exceptions; **`vcs` 9 exceptions (850–895 K)**. All returned states passed the chemical-potential post-check.

## Findings that the production code must handle

1. **Reference pressure.** The bundled NASA data use a 1 atm reference pressure; JANAF and most literature use 1 bar. Comparisons with literature standard Gibbs energies must convert (RT·ln(P°/P_ref) per mole of gas). Equilibrium compositions are unaffected because Cantera handles its own reference state consistently.
2. **Condensed species need an equation of state.** `nasa_condensed.yaml` species have none. Building a graphite phase without one gives an unphysical molar volume, shifting graphite's chemical potential by about 16 kJ/mol and producing **wrong char/carbon equilibria without any error message**. Production code must give graphite a constant-volume equation of state (density 2.26 g/cm³ used here; at ~1 bar its effect is < 0.001 kJ/mol).
3. **Solver choice and post-checks.** Use the `gibbs` multiphase solver (or `auto`). The `vcs` solver failed near the carbon-boundary temperature for this feed. Every equilibrium result must be **post-checked** (reaction affinities from chemical potentials, element balance, carbon activity ≤ 1 when no solid carbon) and rejected if the check fails — the solver's return alone is not trusted. Cantera prints "FAILURE its = …" messages from internal iterations even when a later attempt succeeds; these are logged, not treated as results.

## Deployment
- Wheels exist for Windows (win_amd64), Linux (manylinux_2_28 x86_64/aarch64) and macOS, for Python 3.10–3.14. No compiler needed.
- Linux needs glibc ≥ 2.28: Debian-based images, not Alpine (ADR-0003). Verified in `python:3.12-slim-bookworm`.
- Supabase cannot run it (Edge Functions are Deno); the backend runs in its own container.
- Licence: BSD-3-Clause.
- Cantera 3.2.0 (Nov 2025) works with numpy 2.5.5 in all three environments.

## Python version (decision D-1)
Both 3.12 and 3.14 pass. Linux runtime is fastest; Windows timing differences between 3.12 and 3.14 are not investigated (single run, not a benchmark). Containers stay on 3.12 until the team decides.

## Reference
M. W. Chase, Jr., *NIST-JANAF Thermochemical Tables*, 4th ed., J. Phys. Chem. Ref. Data, Monograph 9 (1998). Tables retrieved from https://janaf.nist.gov/.
