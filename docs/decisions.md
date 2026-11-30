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
| D-3 | Backend host (Render / Fly.io / Railway / VM) | None yet; local Docker only |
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
| D-18 | M7 AI models: defaults D-ML-1 … D-ML-9 in [methodology/ml-baseline.md](methodology/ml-baseline.md) §8 (open experimental data only; HHV-from-ultimate baseline; curation rules; grouped splits; fixed-hyperparameter candidates selected on validation; conformal interval; applicability domain; gasification and pyrolysis pending until ≥ 3 independent open studies; deterministic training, no binary model files) | Implemented 2026-11-30 (v1.0.0) with these defaults; awaiting team confirmation. Result as obtained: ML test MAE 0.70 MJ/kg vs 0.77 for Channiwala & Parikh; weak cross-compilation generalisation. Physics-based anomaly checks (architecture M7) not yet built |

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

