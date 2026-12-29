# Decision log

## Approved by the project team (2026-11-28)

| ID | Decision |
|---|---|
| A-1 | Downdraft gasification first; architecture supports updraft later; fluidized bed as a future extension. |
| A-2 | Anomaly detection starts with physics-based checks; ML later on clearly labelled simulated fault data and validated datasets. |
| A-3 | Steady-state Digital Twin v1 (synchronized biomass and gas flow, temperature distribution, zones, controls); transient simulation later. |
| A-4 | Supabase managed PostgreSQL; architecture kept portable. |
| A-5 | Cantera to be investigated (compatibility, installation, deployment) before use in gasification models. **Spike result (2026-11-28): pass on Windows/Python 3.12 and 3.14 and Linux container; recommendation to adopt with usage rules — awaiting team confirmation.** See [spikes/cantera/README.md](../spikes/cantera/README.md). |
| A-6 | Published experimental datasets and documented references only; no fabricated experimental data; experimental validation kept separate from verification and literature reproduction. |
| A-7 | Incremental, module-by-module development; priorities: scientific accuracy, integrated process modelling, dynamic visualization, functional Digital Twin. |
| A-8 | Integrated pyrolysis–gasification flowsheet with configurable routing; each downstream unit receives the correct upstream streams. |
| A-9 | Charts from actual simulation outputs only; Digital Twin driven by simulation results only. |
| A-10 | Premium dark industrial UI theme throughout. |

## Open — defaults used in M0 until the team decides

| ID | Question | Default applied in M0 |
|---|---|---|
| D-1 | Python version: 3.12 or 3.14 | 3.12 for containers and CI; the Cantera spike tests both |
| D-2 | Pin TypeScript 5.x for the OpenAPI client generator | Pinned to 5.x |
| D-3 | Backend host (Render / Fly.io / Railway / VM) | None yet; local Docker only. Configuration for Render or an own server is prepared ([deployment/hosting.md](deployment/hosting.md)); the owner chooses |
| D-4 | Pyrolysis method: Shafizadeh–Chin-type kinetics + Neves et al. (2011) product distribution | Not implemented in M0 |
| D-5 | Pyrolysis reactor types for v1 (fixed bed, fluidized bed?) | Not implemented in M0 |
| D-6 | Scale-up module alongside M4 or after the twin | Recommended alongside M4 |
| D-7 | Full-text access to chosen validation papers (e.g. Jayah et al. 2003) | — |
| D-8 | Auth: Supabase Auth from v1, or single-user first | Single-user in M0 |
| D-9 | PDF reports: dark only, or dark + print-friendly | — |
| D-10 | Deadline and team size | — |
| D-11 | Heating-value MSD (HHV/LHV): decisions D-HV-1 … D-HV-14 in [methodology/biomass-heating-value.md](methodology/biomass-heating-value.md) §16 | Implemented 2026-11-29. D-HV-1 and D-HV-7 resolved (open-access sources; IPCC cross-check). D-HV-2 and D-HV-5 confirmed by the team's instruction. Recommended options applied as defaults for D-HV-3, -4, -6 and -8 … -13, awaiting confirmation (MSD §16.1) |
| D-12 | M2 pyrolyzer: decisions D-PY-1 … D-PY-6 in [methodology/pyrolysis-unit.md](methodology/pyrolysis-unit.md) §9 (product composition model, temperature range of the kinetics, secondary tar cracking, heat capacities, validation data, reactor types; supersedes the open parts of D-4 and D-5) | Approved 2026-11-29 (recommended options); implemented as M2 v1.0.0. Primary kinetics verified against the original DOE report (OSTI 6809951). Open: validation dataset (D-PY-5) |
| D-13 | M4 equilibrium gasification: defaults D-GA-1 … D-GA-10 in [methodology/gasification-equilibrium.md](methodology/gasification-equilibrium.md) §10 (species set, 600–1200 °C limit, air composition, ER and S/B definitions, cold gas efficiency basis, ash and sulfur treatment, solver) | Implemented 2026-11-29 (v1.0.0) with these defaults; awaiting team confirmation. No experimental validation yet (D-7) |
| D-14 | M3 flowsheet: decisions D-FS-1 … D-FS-7 in [methodology/process-flowsheet.md](methodology/process-flowsheet.md) §8 (char/tar composition source for downstream units, v1 unit set, recycles, routing interface, separator model, Sankey basis, closure tolerances) | Approved 2026-11-29 (recommended options) and implemented (v1.0.0). Differences from the draft are listed in §10 of the MSD; the closure-failure behaviour needs team confirmation. No experimental validation (D-7) |
| D-15 | Milestone M5 redefined by the project team (2026-11-29) as the engineering calculation engine (balances, stream mixing and enthalpy). The visualization engine and multi-run comparison, previously M5 in [architecture.md](architecture.md) §11, need a milestone | Open: milestone for visualization and multi-run comparison |
| D-16 | M5 engineering calculation engine: defaults D-EC-1 … D-EC-10 in [methodology/engineering-calculation-engine.md](methodology/engineering-calculation-engine.md) §9 (scope, energy basis, property method per producing model, 25–1200 °C gas range, no phase change with IAPWS dew point, missing properties never estimated, element set, element flows by difference, tolerances, audit by re-solving stored runs) | Implemented 2026-11-29 (v1.0.0) with these defaults; awaiting team confirmation. No experimental validation (D-7). Found and corrected an M3 dry-basis defect (M3 MSD §12) |
| D-17 | M6 Digital Twin v1: defaults D-DT-1 … D-DT-8 in [methodology/digital-twin.md](methodology/digital-twin.md) §7 (virtual twin of one saved run; 0-D units drawn uniformly at their outlet temperature; conceptual geometry; fixed 25–1200 °C inferno scale; particle density ∝ mass flow, speed not physical; playback of the M2 time series only; state re-solved and audited; nothing stored) | Implemented 2026-11-29 (v1.0.0) with these defaults; awaiting team confirmation. Spatial fields need the 1-D zone model and scale-up geometry (D-6) |
| D-18 | M7 AI models: defaults D-ML-1 … D-ML-9 in [methodology/ml-baseline.md](methodology/ml-baseline.md) §8 (open experimental data only; HHV-from-ultimate & HHV-from-proximate baselines; curation rules; grouped splits; fixed-hyperparameter candidates selected on validation; conformal interval; applicability domain; gasification and pyrolysis pending until ≥ 3 independent open studies; deterministic training, no binary model files) | Implemented 2026-11-30 and updated 2026-12-05 (v1.0.0). Both `ml.hhv_ultimate.baseline` (720 rows, 579 groups, test MAE 0.699 vs CP 0.770 MJ/kg) and `ml.hhv_proximate.baseline` (574 rows, 463 groups, test MAE 0.987 vs Parikh 1.097 MJ/kg) report full dataset SHA-256 & algorithm provenance. Pure physics-based anomaly checks (decision A-2) implemented in `pyroverse_sim.calc.anomaly` and `POST /api/v1/calc/anomaly` (zero ML imports). |
| D-19 | M8 multi-objective optimization: decisions D-OP-1 … D-OP-30, Q1 … Q11 and G-1 … G-7 in [methodology/optimization.md](methodology/optimization.md) §0, §18, §19 and §24 | Implemented 2026-12-05 (v1.0.0, G1 air/oxygen): NSGA-II ask-and-tell search (`pymoo 0.6.2`), 2D hypervolume, Q7(b) IGD & IGD⁺ verification, independent two-call re-evaluation, 2D grid check, §11.3 flags, migration `0004` (`jobs` unchanged per PD-6), 7 API endpoints, single D-OP-27 entry in `jobs/registry.py`, D-OP-30 test update in `test_jobs.py:14`, and Scenario Comparison Optimization UI (`OptimizationSection.tsx`) with save-as-run (D-OP-18). Open: deployment-host 25-minute budget measurement (D-OP-13 step 9), optional G2/P1 in future milestones, D-OP-29 default constraint thresholds. **Audit 2026-12-08:** not accepted. The §16 item 6 cross-check fails for oxygen under the decided Q7(b) rule (IGD 0.00837 > r 0.00814; also fails for seeds 1, 2, 7 and a 4× budget), see MSD §21.3; the 2026-12-05 PASS used IGD⁺, which is not the decided criterion. The step 4–7 decisions in §24 (D-OP-2, -7b, -10, -11, -12, -15, -16, -17, -18, -21) remain unapproved although implemented. **Decided by the team on 2026-12-08:** Q7(b) amended to IGD⁺ ≤ r (Ishibuchi et al. 2015; same reference front, scaling and r) for §16 items 5 and 6; under it the analytic benchmarks and the air and oxygen cross-checks pass (MSD §16, §21.3). Plain IGD is kept as a diagnostic. M8 remains not accepted until the step 4–7 decisions are approved. |

## M0 implementation notes (2026-11-28)

| Item | Status |
|---|---|
| Environment configuration with production safety checks | Done |
| Supabase-compatible database settings and `check_db.py` | Done; **not connected yet** (needs the owner's Supabase project) |
| RFC 9457 errors, request ids, structured logging | Done (ADR-0004) |
| Jobs table, job API, RQ worker, live progress | Done (ADR-0004) |
| Reference seeding and references API | Done |
| CI workflow | Extended; **never run on GitHub** (no remote yet) |
| Auth | Waiting for D-8 |

## Data corrections to stored runs

Changes made directly in the database to records in `simulation_runs`. Runs have no edit endpoint and no data-quality flag, so the run name is the only label that can mark a test record. Inputs, outputs, code version and timestamps are never changed.

| ID | Date | Records | Change | Reason and approval |
|---|---|---|---|---|
| DC-1 | 2026-11-29, 07:21 UTC | `39c7a8d5-77f7-4e15-a6e9-c82b7157f34b` (biomass characterization) | Name changed from "Coconut shell — Jiang, Morgan & Tsai (2024)" to "TEST (heating-value verification; HHV 20.5 is not a measurement)", by a direct SQL `UPDATE` 26 s after the run was saved | The heating-value UI test (`reports/2026-11-29_heating_value_verification/logs/verify-hv-ui.mjs`) enters HHV 20.5 MJ/kg as a measured value and saves under the library record's name. Renamed by the development session during that verification so the test value is not mistaken for data. No team approval was recorded at the time; the change was found in the session transcript and recorded here on 2026-12-03 |
| DC-2 | 2026-12-03, about 21:07 IST | `97c60dc6-75b6-4f61-b4e5-aeb6d42731ed`, `06e9f7ec-eaea-426a-937c-babb46197169`, `204b9e7a-8eec-4a07-86b1-d115683338df`, `ecc8ddcf-19aa-48af-a771-01f15b44483b`, `786d27b7-d177-42b4-92c4-9d2cf0b36932` (biomass characterization) | Name changed from "Coconut shell — Jiang, Morgan & Tsai (2024)" to "TEST (heating-value UI regression, M4; HHV 20.5 is not a measurement)", with M4, M3, M5, M6 and M7 respectively: the milestone during which each was created | Finding E1 of the 2026-12-03 audit: the same UI test, re-run as a regression check in M3 to M7, saved five more runs under the library name. They stored HHV 20.5 MJ/kg as measured (`hhv_source` empty) next to the Jiang 2024 citation, which applies to the composition only. Jiang 2024 reports 20.92 ± 0.07 MJ/kg. No stored pyrolysis, gasification or flowsheet run, job or training row used them. **Approved by the team on 2026-12-03.** Applied in one transaction that committed only if exactly these 5 rows matched (5 matched). A `pg_dump` of `simulation_runs` (97 rows) was taken first and kept outside the repository. Afterwards: 97 runs, with inputs (without name) and outputs unchanged by checksum |

Follow-up from DC-1 and DC-2, open:

- Each renamed run's stored inputs keep the original sample name, which the report's inputs table shows as "Sample name". Changing it would alter stored inputs and needs its own approval.
- Jiang 2024 measured its calorific value with a bomb calorimeter on oven-dried samples (Sec. 2.2.3). A team member should confirm in the PDF that Table 1 footnote a ("on a dry basis") covers the calorific row. The team can then decide whether to load 20.92 MJ/kg into the library record `coconut-shell-jiang-2024`, which would be used in new runs only. The same record's note quoting a volatile-matter uncertainty of "± 30468" should read "± 304", as printed.
- Preventing a repeat: future runs of the heating-value UI test set a TEST run name, as the pyrolysis UI test does. A data-quality or test flag for runs belongs in the planned experimental-data MSD.

