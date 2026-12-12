# MSD: Multi-objective optimization (M8) — draft for team approval

| | |
|---|---|
| Status | **Revision 10, 2026-12-08.** The team adopted IGD⁺ ≤ r as the acceptance rule of §16 items 5 and 6 (Q7(b) amended, §16, §21.3). Steps 4–8 of §20 are implemented in code (§21.2), but their decisions in §24 are still awaiting team approval, so M8 is **not accepted**. **Revision 9, 2026-12-04. Steps 0–3 of §20 are done; steps 4–7 still wait for team decisions (§24).** Revision 9 records the G1 robustness scan (§3.4, §21): all 119,790 points of the outer box are ok and every check closed, so the default bounds are the whole outer box; the fixed CV is set to 2100 from the scan, with a stated margin awaiting confirmation (G-4). It also records a single-state G1 evaluation in the Digital Twin, added at the user's request without any search (§12). Revision 8 records the team's decisions of 2026-12-04 (§0): pymoo 0.6.2 may be checked and installed (G-7); v1 offers air and oxygen at 101.325 kPa with the agent at 25 °C, and the robustness scan runs on the five cited library feeds on a grid of T in 5 °C steps × ER in 0.01 steps (D-OP-28, D-OP-4, D-OP-5, D-OP-7a); the IGD acceptance rule of §16 items 5 and 6 (Q7b); and the step-3 proposals: no other objective pair, refusal of C-G2 with Q_max < 0 while Q⁺ is an objective, the constraint scales and the abort thresholds (D-OP-9 scales, D-OP-14). Revision 7 records the resolution of D-OP-30: a one-line change to the expected kind list in `backend/tests/test_jobs.py:14` (§14.2, §18, §22.8). It was proposed in revision 7 and **approved by the team on 2026-12-01**. Revision 6 records the team's decision on D-OP-27: exactly one new entry in `backend/app/jobs/registry.py` registers the optimization job kind (§0, §14.2). It adds D-OP-30 for an existing test that the registration would break. It also records the team's reconfirmation of D-OP-26 after the review of §22.7, and a proposed rule for C-G2 with Q_max < 0 (§5). Revision 5 records the team's approval of the default objective pair: maximize cold gas efficiency and minimize the external heat demand Q⁺ (D-OP-26, §4.4). The approval rests on the objective-pair study of §22.5. Revision 5 also records the team's answer to Q11: supplying external heat to the gasifier is a design option. No optimization code, no dependency (pymoo is not installed), no migration and no interface change exist. Revision 4 records the eight project decisions of 2026-11-30 (§0) and narrows v1 to the G1 study. It resolves or classifies conflicts X-1 to X-10 and gaps G-1 to G-7 of the decision review of revision 3 (§22.3), and adds a two-objective formulation for engine gas, checked against M4 (§4.4, §22.4). **The project decisions do not approve any engineering parameter, constraint, threshold or algorithm setting.** These stay open in §18 until the team approves them. Implementation starts only after the blocking decisions of §18 are approved and the robustness scan of §3.4 passes. No optimization result exists or is claimed. |
| Milestone | M8 (architecture §11). Architecture §4: "NSGA-II (pymoo) on the physics model; ML surrogates only inside their applicability domain, with final candidates re-verified by physics." |
| Planned code | `packages/pyroverse_opt/` (problems, evaluation, search, Pareto analysis, verification); `backend/app/api/v1/optimize.py`, `backend/app/services/optimize.py`, `backend/app/schemas/optimize.py`; the job kind `optimization_study`, registered by exactly one new entry in `backend/app/jobs/registry.py` (D-OP-27, decided 2026-12-01); migration `0004` (new tables only); an Optimization section on the Scenario comparison page |
| Depends on | M1 (feed), M4 (equilibrium gasifier), M3 (flowsheet route A), M5 (balance audit), all **unchanged**. M2 and route B only for the deferred P1 (§23). |
| Inspected for revision 3 | `docs/architecture.md` (§4, §5, §6, §11); MSDs `gasification-equilibrium.md`, `pyrolysis-unit.md`, `process-flowsheet.md`, `engineering-calculation-engine.md`, `ml-baseline.md`; code: `gasification/equilibrium.py` (`_validate`, adiabatic solution, efficiencies, `_q` rounding), `pyrolysis/kinetics.py`, `pyrolysis/unit.py`, `flowsheet/engine.py` (`_validate`, gasifier summary, heat with sulfur term), `calc/adapters.py`; `backend/app/jobs/registry.py`, `runner.py`, `api/v1/jobs.py`, `db/models/job.py`, `db/models/run.py`, `core/config.py`, `tests/conftest.py`; rq 3.0.1 (`JobTimeoutException`); `frontend/src/features/scenarios/ScenariosPage.tsx`; `packages/pyroverse_opt/` (stub) |
| Inspected for revision 4 | `backend/app/core/config.py` (`job_timeout_s`), `.env.example`, `docker-compose.yml`, `backend/app/jobs/runner.py` (`execute_job`, `rq_enqueue`), `backend/app/jobs/registry.py`, `backend/app/workers/worker.py`, `backend/app/api/v1/jobs.py` (event stream), `backend/app/db/models/job.py`; `frontend/src/features/jobs/useJobEvents.ts`, `frontend/src/features/reports/ReportsPage.tsx`; rq 3.0.1 `worker/base.py` (`perform_job`) and `worker/worker_classes.py` (work-horse monitor); M4 `equilibrium.py` (gas LHV, cold gas efficiency, feed enthalpy). Checks run with the unchanged M4 model are recorded in §22.4 |
| Inspected for revision 5 | M4 `equilibrium.py` (`heats_of_combustion`, `simulate_fuel`, `_feed_enthalpy_kj`, `_products_enthalpy_kj`, `stoichiometric_o2`, `agent_moles`); M1 `heating_value.py` (`net_from_gross_constant_pressure`, `to_as_received_net`). Checks recorded in §22.5 |
| Inspected for revision 6 | `backend/app/jobs/registry.py`, `runner.py` and `workers/worker.py` (the worker's import chain); `backend/tests/test_jobs.py` (kind-list assertion, registry patching); `frontend/src/features/jobs/JobsPanel.tsx` (kind labels); `frontend/src/api/client.ts` (`jobKinds`). Recorded in §22.6 |
| Inspected for revision 7 | `backend/tests/test_jobs.py` (all tests) and `backend/tests/conftest.py`. Test runs with a stand-in kind, recorded in §22.8 |

## 0. Project decisions (2026-11-30)

The team made these decisions; they are recorded as given. **They are project-level decisions.** They do not approve any engineering parameter, constraint, threshold or algorithm setting in this specification; those remain decisions in §18.

| ID | Project decision | Effect on this specification | Left open by it |
|---|---|---|---|
| PD-1 | Primary purpose: **engine gas for energy generation.** | Answers Q1. The objectives are chosen for engine gas (§4.4). O-G2 (H₂ yield) is not offered in v1. | The objective pair (D-OP-26); constraint thresholds (D-OP-29) |
| PD-2 | **G1 is the primary optimization study.** | G1 is the only study type enabled in v1 (§1). Settles D-OP-1 for G1. | Agents and fixed inputs offered (D-OP-28); search bounds (§3.4) |
| PD-3 | **G2 is conditional.** It is included only after technical feasibility and steam-only operating relevance are established. | G2 stays designed but disabled in v1 (§1). Its enabling conditions are listed in §3.2. D-OP-25 and the G2 part of Q4 become enabling conditions. | Whether the conditions are met |
| PD-4 | **P1 is deferred from M8 v1.** | P1 leaves the v1 scope, catalogue, tests and implementation sequence. Its design is kept as roadmap notes (§3.3, §4.5, §5, §23). D-OP-6, D-OP-8, Q3 and the P1 parts of Q7 are deferred. | — |
| PD-5 | **An estimated feedstock HHV is allowed,** but must be explicitly labelled as estimated throughout results and reports. | Settles D-OP-24 and Q9. Labelling rules: Rule 2 (§4.2) and §15. | — |
| PD-6 | **The existing background-jobs architecture must not be modified.** | Answers Q6 ("no change"). Settles D-OP-13 (global timeout only), D-OP-19 (cancel flag on the study), D-OP-20 (handler guard only) and D-OP-22 (shared queue and worker). The `jobs` table, runner, enqueue function, worker and jobs API are reused unchanged (§14). | Registration of the new job kind: settled by D-OP-27 (below) |
| PD-7 | **Target optimization run time: 25 minutes per study.** | The total study budget is at most 1500 s, verification included (§7.2). | Whether the safety margin suffices, and the cost-variance factor (D-OP-13). **The target is not yet verified.** |
| PD-8 | **Two objectives in v1.** | Answers Q8. Three-objective studies are out of v1; the front and hypervolume are two-dimensional. | The pair itself (D-OP-26) |

Route D is deferred as well (D-OP-3), as instructed with the request for revision 4.

**Team decision of 2026-12-01.** The team approved D-OP-26. The default G1 objective pair is: maximize cold gas efficiency (O-G1) and minimize the external heat demand Q⁺ (O-G4) (§4.4). This approves the pair only. Thresholds, tolerances and algorithm settings remain open in §18. The team reconfirmed this approval on 2026-12-01, after the review recorded in §22.7. The team also answered Q11: **supplying external heat to the gasifier is a design option**, so the whole (CGE, Q⁺) front is relevant.

**Team decision on D-OP-27 (2026-12-01).** Exactly **one new entry in `backend/app/jobs/registry.py`** is allowed, to register the `optimization_study` job kind. The team's restrictions:
1. the existing jobs architecture is not redesigned or replaced;
2. existing job kinds and their behaviour are not modified;
3. the shared worker architecture is not changed;
4. no separate queue or worker is introduced;
5. the global job timeout is not changed;
6. the optimization job uses the existing job framework;
7. this specification documents why the entry is necessary, and how job registration differs from an architecture change (§14.2).

**Team decision on D-OP-30 (2026-12-01).** The team approved one test-only change: line 14 of `backend/tests/test_jobs.py` expects `["biomass_batch", "optimization_study"]` instead of `["biomass_batch"]`. No other test changes, and the registry entry is placed after `biomass_batch` (§14.2). It is applied at §20 step 7, not before.

**Team decisions of 2026-12-04.** Given in answer to the four questions put to the team that day; recorded as given.
- **G-7: approved.** Check pymoo 0.6.2 against the installed numpy 2.5.5 and Python 3.12, then install it into the project environment only, pinned in the `optim` extra of `pyroverse_opt`. If the check fails, stop and report. The backend image is updated at §20 step 9. (PyPI metadata read before the question: 0.6.2 has Python 3.12 wheels for Windows and Linux, requires numpy ≥ 1.19.3 with no upper limit, and pulls in matplotlib, moocore, autograd, cma, alive-progress and Deprecated.)
- **D-OP-28, D-OP-4, D-OP-5 and D-OP-7(a): decided.**
  - G1 agents in v1: **air and oxygen.** Steam and air + steam are not offered in v1. Every v1 study therefore has two decision variables (T, ER) and gets the grid check of §11.4.
  - Fixed inputs offered: **pressure 101.325 kPa** only, and the **agent at 25 °C**.
  - Scan feeds: the **five cited library records** (`data/seeds/feedstocks.json`). A study on another feed records that its feed was not among the scanned ones (§3.4).
  - Outer scan box: T 600–1200 °C × ER 0.01–0.99.
  - Scan resolution: **T in 5 °C steps × ER in 0.01 steps** (121 × 99 points per agent and feed).
  - Oxygen studies state that **the energy to produce the oxygen is not counted** (§15).
- **Q7(b): decided — the reference-resolution rule.** See §16 items 5 and 6. **Amended by the team on 2026-12-08:** the distance measure is IGD⁺ instead of IGD (§16, §21.3).
- **Step-3 proposals: approved as written.** No objective pair other than (CGE, Q⁺) in v1; C-G2 with Q_max < 0 is refused at study creation while Q⁺ is an objective (§5); the fixed constraint scales of §5 (D-OP-9); the abort thresholds of §8.4, 25 % per batch and 5 % overall (D-OP-14). The scales and thresholds remain **provisional and without a source**; the abort thresholds are revisited against the scan's failure rate.
- **Not decided on 2026-12-04, and still blocking:** the step-4 search settings (D-OP-2, D-OP-10, D-OP-11, D-OP-12, D-OP-16, D-OP-7b); the step-5 to step-7 proposals (D-OP-15, D-OP-17, D-OP-18, D-OP-21, the D-OP-27 import detail); and acceptance of the PD-6 and PD-7 consequences (§24).

## 1. Purpose and scope

**Purpose.** For a given feed, find the trade-offs that the verified M4 equilibrium model predicts between competing measures of **engine gas for energy generation** (PD-1).

The result is a Pareto set: the candidates that no other candidate beats on both chosen objectives at once.

**Scope of v1.** Single-feed, single-agent studies on one saved M1 characterization run.

| Study type | Model path (§11) | Agents | Decision variables | Status in v1 |
|---|---|---|---|---|
| **G1 — Gasifier, specified temperature** | M4 directly; M3 route A + M5 audit as integrity check | **Air and oxygen** (D-OP-28, decided 2026-12-04). Steam and air + steam are designed but not offered in v1 | T and ER (air, oxygen); designed, not offered in v1: T and S/B (steam); T, ER and S/B (air + steam) | **Enabled: the primary and only v1 study (PD-2)** |
| **G2 — Gasifier, autothermal** (adiabatic mode, Q = 0) | As G1 | Air, oxygen, air + steam; steam alone (D-OP-25) | ER; ER and S/B; S/B (steam alone) | **Conditional, disabled (PD-3).** Enabling conditions: §3.2 |
| **P1 — Pyrolysis programme** | M2 directly; M3 route B + M5 audit | — | Final temperature, heating rate, hold time | **Deferred from v1 (PD-4).** Roadmap: §23 |

**Search method (D-OP-2).** Every v1 study has two or three decision variables:
- **Two variables** (G1 with air, oxygen or steam): NSGA-II, followed by an exhaustive grid check in the same study (§11.4).
- **Three variables** (G1 with air + steam): NSGA-II.

Grid enumeration as the search method itself is kept in the design only for one-variable G2 studies, which are disabled in v1 (§6).

**Objectives (PD-8, D-OP-26).** Exactly two per study: maximize cold gas efficiency and minimize the external heat demand Q⁺. The team approved this pair on 2026-12-01 (§4.4).

**Out of scope for v1:**
- P1 (PD-4) and route D (D-OP-3);
- route C, which needs measured char data;
- pressure as a variable (D-OP-4);
- more than two objectives (PD-8);
- the H₂-yield objective (PD-1);
- uncertainty propagation of the feed analysis;
- any ML surrogate (§10);
- G2, until enabled (PD-3).

**What the result means.** Every optimum is an optimum **of the model**: the 0-D equilibrium gasifier, under its stated assumptions. It is not a recommended operating point for a real reactor or engine, and no experimental validation exists (D-7).

## 2. Existing physics models that can be used

| Model | ID, version | Used for | Limits enforced by the model | Measured cost of one call* |
|---|---|---|---|---|
| M1 characterization and heating value | `pyroverse_sim.biomass.characterization` and `.heating_value` | The study's fixed feed: dry-basis ultimate analysis, moisture, ash and HHV (measured, or the labelled Channiwala & Parikh estimate, PD-5) | Closure checks; correlation validity ranges | — (once per study) |
| M4 equilibrium gasifier | `gasification.equilibrium.gibbs_0d` 1.0.0 | **Source of every gasifier objective** (direct call, §11.1) | T 600–1200 °C; 0 < ER < 1; 0 < S/B ≤ 5 kg/kg dry; steam 100–1000 °C; P 50–3000 kPa; agent 0–1000 °C (`_validate`). Adiabatic mode refuses outside 600–1200 °C after computing Q at both limits | 21 ms (specified, air); 31 ms (steam); 47 ms (adiabatic) |
| M2 pyrolyzer | `pyrolysis.unit.isothermal_particle` 1.0.0, kinetics `thurner_mann_1980` | **Not used in v1** (P1 deferred, PD-4) | See §3.3 | 293 ms (25 → 375 °C, 10 K/min, 30 min hold) |
| M3 flowsheet | `flowsheet.sequential_modular` 1.0.0 | Route A on identical inputs, for the integrity check and the M5 audit | Route requirements (`_validate`) | Route A 22 ms |
| M5 calculation engine | `calc.engine` 1.0.0 | Balance audit of the route A result; input adapter `route_for_gasification` | Tolerances D-FS-7 (mass and elements 10⁻⁸, energy 10⁻⁶) | ≈ 1 ms |

\* Measured on the development machine on 2026-11-30, for planning only. Machine speed varied by about 2× during the project. Each M4 call also computes M4's built-in composition sweep over 600–1200 °C, and these times include it.

**Estimated cost of one complete evaluation** (direct call + route + audit, §11.1): G1 ≈ 45–55 ms. For reference only: G2 ≈ 95 ms, plus two 21 ms calls when a candidate is refused (§8.2); P1 ≈ 0.6 s. These are sums of measured parts. They are re-measured on the deployment worker before defaults are fixed (§7.2, §20 step 9).

**Not used:**
- **ML models.** No gasification or pyrolysis ML model exists (M7, D-ML-8).
- **The M7 HHV model.** The feed HHV comes from M1, never from ML (§10).

## 3. Decision variables and their bounds

### 3.0 Validated, model-accepted and default bounds (R-3)
This specification keeps three kinds of bound apart:
- **Validated:** backed by a documented verification. Only two ranges qualify:
  - the M4 temperature range 600–1200 °C (thermodynamic data within 2 kJ/mol of NIST-JANAF, M4 §3);
  - the M2 temperature bands (§3.3).

  No range is experimentally validated (D-7). **No range in this specification is a validated operating range of a real gasifier or engine.**
- **Model-accepted:** what the model's input checks allow, for example ER, S/B and pressure in M4 `_validate`. These limits are **not validated**. M4's tests (`test_gasification.py`, physics and API) exercise:
  - individual points at ER 0.12, 0.25 and 0.3, and at S/B 0.5 and 0.8;
  - refusals at ER ≥ 1;
  - a solver-robustness sweep over 121 temperatures (600–1200 °C in 5 °C steps) across the carbon boundary, at ER 0.12 with air for one feed (M4 §8).

  No test covers the full ER × S/B × T box.
- **Default search bounds:** the model-accepted limits, narrowed to the region that passes the robustness scan of §3.4, and never wider. Users may narrow them further. All bounds are read in code from the model constants (for example `T_MIN_C` and `T_MAX_C`), so the optimizer and the model cannot disagree.

### 3.1 G1: gasifier, specified temperature (v1)

| Variable | Symbol | Unit | Kind of bound | Model limit | Proposed default search bounds |
|---|---|---|---|---|---|
| Equilibrium temperature | T | °C | Validated (thermodynamic data) | 600–1200 | 600–1200 |
| Equivalence ratio | ER | — | Model-accepted (D-GA-4 definition) | 0 < ER < 1 | 0.01–0.99 (D-OP-5); the §3.4 scan found no point to exclude, so the default is the whole outer box |
| Steam-to-biomass ratio | S/B | kg/kg dry fuel | Model-accepted (D-GA-5) | 0 < S/B ≤ 5 | 0.01–5, narrowed by §3.4 (D-OP-5) |

**Fixed per study:**
- the agent (categorical): air or oxygen in v1 (D-OP-28, decided 2026-12-04);
- the pressure: 101.325 kPa, the only value offered in v1 (D-OP-4, D-OP-28, decided 2026-12-04);
- the agent temperature: 25 °C, the only value offered in v1 (D-OP-28). The steam temperature does not apply, since no steam agent is offered in v1;
- an optional ash heat capacity;
- **the feed basis (R-6).** G studies have **no feed-rate input**. Every quantity is per kg of dry fuel, with M4's own semantics:
  - the feed moisture is included when the M1 run reports it;
  - when it does not, the feed is treated as dry, with M4's own warning, which is carried into the study record and shown with the results.

  Route inputs are built with `pyroverse_sim.calc.route_for_gasification`, as M5 does. This avoids the flowsheet's dry-basis convention (M3 MSD §12), which would remove a reported moisture. Verified on 2026-11-30 (§22.2): route A built this way reproduces the direct M4 call exactly, with and without a reported moisture. The basis is recorded in the study configuration.

**Evidence so far (not the scan).** In the revision 4 check (§22.4), all 1,534 G1 grid points returned a result; none was refused or failed. The grid covered two feeds, the agents air, oxygen and steam, T 600–1200 °C in 50 °C steps, ER 0.05–0.95, and S/B 0.1–5 with steam at 150 °C. That check is coarser than the scan of §3.4. It had no route call and no M5 audit, and no points at ER below 0.05 or above 0.95. It does not set bounds.

### 3.2 G2: gasifier, autothermal (conditional, disabled in v1, PD-3)
Design, kept for when G2 is enabled:
- **Agents:** air, oxygen, air + steam; **steam alone** per D-OP-25.
  - Without oxidant, the heat must come from the steam's sensible heat.
  - A check on 2026-11-30 (§22.2) ran 18 combinations for each of two feeds: S/B 0.01–5, steam at 150, 500 and 1000 °C. M4 found an adiabatic solution in range in exactly one combination per feed: S/B 5 with steam at 1000 °C (635.0 °C for the coconut test feed, 668.3 °C for the bagasse library feed). The other 17 were refused below 600 °C.
  - Steam-alone G2 is therefore feasible only in a narrow corner at M4's input limits. Whether feasibility begins anywhere between 500 and 1000 °C of steam is unknown, because only three steam temperatures were tested.
- **Variables:** ER (air, oxygen), ER and S/B (air + steam), or S/B (steam alone, with the steam temperature fixed by the user), with the bounds of §3.1.
- **Temperature** is an **output** of the adiabatic energy balance. A candidate whose adiabatic temperature falls outside 600–1200 °C is refused by M4 and handled as in §8.2.
- **Feed:** G2 needs a feed HHV (M4 §5). With an estimated HHV, every G2 objective depends on it (Rule 2).

**Enabling conditions (PD-3).** G2 is enabled only when all of these hold and the team has approved them in §18:
1. **Technical feasibility:**
   - a G2 robustness scan over ER and ER × S/B for each agent, recorded in this MSD, with no failed point and every audit closing;
   - the graded-refusal path (§8.2) verified on the refused points;
   - the scale s_Q decided (G-3).
2. **Steam-only operating relevance:** the team states whether steam-only operation at or near M4's steam-temperature limit of 1000 °C is practically relevant (Q4, D-OP-25). If not, G2 is enabled without steam alone.
3. **Approval** to enable G2, recorded in §18.

Until then, the catalogue shows G2 as "not enabled". G2-specific code (the adiabatic evaluation path, graded refusals, and one-variable grid enumeration as the search) belongs to the conditional step of §20, not to v1.

### 3.3 P1: pyrolysis programme (deferred from v1, PD-4; roadmap note)
Kept unchanged for a later revision:

| Variable | Unit | Bands documented for the kinetic set | Proposed default search bounds |
|---|---|---|---|
| Final temperature T_f | °C | **Fitted** 325–385; **investigated** 300–400 (source experiments); **kinetic control** stated below 450 for particles under 2 mm. M2 refuses outside 300–450 and warns outside 325–385 (D-PY-2) | 300–450, with C-P2 on (§5) and the T_f > 400 °C rule of D-OP-6 |
| Heating rate β | K/min | > 0. **No documented validity range** | **None until Q3 is answered.** P1 cannot run without it |
| Hold time | min | ≥ 0. **No documented upper bound.** Secondary tar reactions are not modelled (D-PY-3); the source fitted 3–10 min data | **None until Q3 is answered** |

**Fixed per study:** the initial temperature (default 25 °C), pressure, particle size (thermally thin, under 2 mm per the source), and the product data, which affect only the energy balance (§4.5).

### 3.4 Robustness scan: acceptance gate before any search (R-3)
Before the optimizer is built, a documented grid scan runs over the full proposed box of every v1 agent:
- **air, oxygen:** T × ER;
- **steam:** T × S/B;
- **air + steam:** T × ER × S/B. Revision 3 listed only the two-variable planes, which do not cover this three-variable study.

**Scan conditions (G-6, D-OP-28).** The scan runs at the feeds, pressures, agent temperatures and steam temperatures that v1 offers, and the study record says whether its feed and fixed inputs were among them. **Decided on 2026-12-04:** air and oxygen; 101.325 kPa; agent at 25 °C; the five cited library feeds, each characterized by M1 with the Channiwala & Parikh HHV estimate (none of the records carries a measured HHV, so every scan value that depends on the HHV is labelled estimated, Rule 2); T 600–1200 °C in 5 °C steps × ER 0.01–0.99 in 0.01 steps (D-OP-7a). Only the air and oxygen planes are scanned; the steam and air + steam boxes listed above are not offered in v1. Every candidate is still checked individually (post-check, two-call agreement, M5 audit; §11.1). The G2 scan is an enabling condition of G2 (§3.2), not part of v1.

**Recorded per point:**
- the outcome (ok, refused, failed);
- M4's post-check value and the element residual;
- the route agreement and the M5 audit result;
- Q and both default objectives.

The Q values supply the fixed CV of §5 (G-4) and show where a given heat limit can be met.

**Result.** The default search bounds become the largest box, within the model limits, in which **no point fails** and every audit closes. The scan and its result are added to this MSD, so the defaults rest on evidence. The grid resolution is D-OP-7(a). The steps must resolve the carbon boundary, which the §22.4 check found to coincide with the maximum of the cold gas efficiency along ER.

**Scan of 2026-12-04 (record: `reports/2026-12-04_m8_robustness_scan/`: script, log, `summary.json` and every point in `points.csv.gz`).** 5 feeds × 2 agents × 121 temperatures × 99 ER values = **119,790 points, each a full two-call evaluation with the M5 audit. Every point is ok: none refused, none failed, every route check and audit closed** (per-combination figures in §21). Hence:
- **Default bounds (D-OP-5): the whole outer box**, T 600–1200 °C × ER 0.01–0.99, for both agents. `problems.DEFAULT_BOUNDS` keeps these values; a test ties them to the scan record.
- **Fixed CV (G-4): 2100**, ten times the largest violation any admissible set of thresholds can give an evaluated candidate in the box (202.9), rounded up to the next hundred. The factor ten is a margin without a source and awaits team confirmation.
- **Failure rate:** 0 of 119,790. The provisional abort thresholds of D-OP-14 (25 % per batch, 5 % overall) are not contradicted; the scan gives no evidence for tighter or looser values.
- **Carbon boundary.** On every combination the grid front's Q⁺ = 0 end lies at ER 0.25–0.31 with X_C ≥ 0.991, and the front spans ER 0.12–0.31; the 0.01 ER step resolves it.
- **Fronts limited by the temperature bound.** In all ten combinations the maximum-CGE end of the grid front lies at T = 1200 °C, the upper bound (one point per front at a grid bound). The highest CGE a study reports is therefore set by that bound, and must be reported as such (R-14 bound flag, §11.3).

## 4. Objective functions

**Source of values (R-1).** Every objective comes from the **direct** M4 result object, `GasifierResult`, per kg of dry fuel.

M3 route results are used only for the integrity check and the M5 audit (§11.1). No new physical equation is introduced. The one transformation, Q⁺ (§4.1), is defined explicitly.

- **Senses.** Each objective is maximized or minimized. Internally, maximization is applied as minimization of the negative.
- **Number.** Exactly **two** objectives per study in v1 (PD-8).
- **Units.** Values are stored in physical units, unscaled.

### 4.1 Gasifier objectives

| ID | Objective | Sense | Definition (source) | Depends on feed HHV (G1) | Offered in v1 |
|---|---|---|---|---|---|
| O-G1 | Cold gas efficiency, LHV basis | max | CGE = E_gas / F (§4.4): dry-gas chemical energy over feed LHV per kg dry fuel. When the feed moisture is not reported, M4 uses the dry-basis LHV (M4 §4, D-GA-6; R-19). The basis is recorded with the study (§3.1) | **Yes, as a common factor** (§4.4) | **Objective 1 of the approved pair** |
| O-G2 | H₂ yield | max | n_H₂, mol per kg dry fuel, from `GasifierResult.gas_mol_per_kg` | No (G2: yes) | **No** (PD-1: H₂ production is not the v1 purpose) |
| O-G3 | Dry-gas LHV | max | E_gas / V_dry, MJ/Nm³, from `GasifierResult.gas_lhv_mj_nm3` (M4 §4) | **No** (G2: yes) | Reported with every candidate; constraint C-G3. Not an objective in the approved pair |
| O-G4 | External heat demand | min | **Q⁺ = max(Q, 0)**, MJ/kg dry fuel, where Q = `GasifierResult.heat_duty_mj_per_kg` (M4 §4: Q = H_out − H_in; + means heat is supplied). **G1 only**: in G2, Q = 0 by construction | **Yes, as a uniform shift** (§4.4) | **Objective 2 of the approved pair** |

**Removed or changed after review:**
- **Carbon conversion** (R-21) is not an objective. It equals 1 wherever the equilibrium has no solid carbon, which is most of the domain. It is offered only as constraint C-G1.
- **Dry-gas yield** (R-9) is dropped. With air it includes N₂, so maximizing it rewards nitrogen dilution.
- **Signed heat duty** (R-2) is replaced by Q⁺. Q < 0 means heat must be *removed* (more fuel is burnt), and minimizing signed Q would reward that loss. The heat to be removed, Q⁻ = max(−Q, 0), is **reported** with every G1 candidate. It is not an objective.

**Sulfur term.** Q is M4's own duty, which excludes the oxidation energy of unreacted sulfur (S is not in the M4 species set). The M3 route value includes it (`flowsheet/engine.py`, gasifier heat). As in M5, the sulfur term is shown separately and enters the cross-check of §11.1. It is not added to Q.

### 4.2 Admissibility and labelling rules
- **Rule 1 (R-7).** Every G1 study must include the heat demand, **whatever the other objective is**: either O-G4 (Q⁺) as an objective, or the heat-demand constraint C-G2.
  - At a fixed temperature, external heat raises cold gas efficiency (which can exceed 1; M4 §7) and gas LHV.
  - The §22.4 check confirms it: without a heat limit, every point on the (CGE, gas LHV) front needed 3.65–8.08 MJ/kg of external heat (§4.4).
  - The approved pair (D-OP-26) meets Rule 1 through O-G4, so C-G2 is optional.
- **Rule 2 (R-20, PD-5).** Every value that depends on an estimated feed HHV is labelled `estimated_correlation` and is shown as estimated **wherever it appears**: candidate table, front plot (axis title), constraint values, study summary, progress messages, exports, and runs saved from candidates.
  - In **G1**, the values that depend on it are O-G1 (CGE), Q, Q⁺, Q⁻ and the C-G2 feasibility. O-G3, the gas composition and the carbon conversion do not depend on it, because the equilibrium composition depends only on the elements, the temperature and the pressure.
  - In **G2** (conditional), the temperature follows from the energy balance, so **every** objective depends on it.
  - A study on a feed with an estimated HHV also carries a study-level label, "estimated feed HHV (Channiwala & Parikh correlation)", on every page and export of that study.
  - M4's own labels cover only Q, the adiabatic temperature and the efficiencies. The optimizer applies Rule 2 to its own records; M4 is not changed.
- **Rule 3.** Q⁺ is zero for every candidate with Q ≤ 0, so those candidates tie on that objective. They are separated by the other objective, and Q⁻ is shown for them.

### 4.3 Physical caution for G1
In the specified-temperature mode, temperature and oxidant are independent: the model can hold any temperature with external heat. Every G1 result shows Q, Q⁺ and Q⁻ next to it, and the interface states when Q > 0 (allothermal operation).

### 4.4 Two-objective formulation for engine gas (D-OP-26, approved 2026-12-01)

**Approved formulation.** On 2026-12-01 the team approved the default G1 objective pair:

| Element | Formulation | Status |
|---|---|---|
| Objective 1 | **Maximize O-G1, cold gas efficiency (LHV basis)** | **Approved** (D-OP-26) |
| Objective 2 | **Minimize O-G4, external heat demand Q⁺ = max(Q, 0)**, MJ/kg dry fuel | **Approved** (D-OP-26) |
| Heat (Rule 1) | Met through O-G4. C-G2 (Q ≤ Q_max, optionally two-sided) stays available but is not required | — |
| Gas quality | Dry-gas LHV (O-G3) is reported with every candidate. It becomes constraint C-G3 once an engine minimum LHV is approved | LHV_min unresolved (D-OP-29) |
| Carbon conversion | C-G1 available | Threshold unresolved (D-OP-29) |
| Reported with every candidate | Q, Q⁻, gas LHV, carbon conversion, solid carbon, V_dry, sulfur term | — |
| Other pairs | Proposed: none offered in v1. §22.5 found them degenerate, or limited by the bounds or the heat limit | Proposed; needs sign-off |

The approval covers the pair only. Thresholds, tolerances and algorithm settings remain open in §18.

**Definitions, as M4 computes them** (`gasification/equilibrium.py`, `simulate_fuel`; M1 `biomass/heating_value.py`):
- E_gas = Σ n_i·LHV_i, MJ per kg dry fuel, with i = H₂, CO, CH₄, and LHV_i at 25 °C from `heats_of_combustion`.
- V_dry = n_dry·V_n, the dry-gas volume in Nm³ per kg dry fuel. n_dry includes N₂, CO₂ and any O₂. By the element balance, V_dry = V_n·(n_C,feed·X_C + n_H₂ + n_N₂ + n_O₂).
- F = the feed LHV per kg dry fuel: LHV_p,ar·(1 + m) when the moisture is reported (m in kg water per kg dry fuel), otherwise LHV_p,db. With M1's conversions (`net_from_gross_constant_pressure`, `to_as_received_net`), F = LHV_p,db − Δh_vap·m. **F is one constant per study.**
- O-G1: CGE = E_gas / F. O-G3: LHV_gas = E_gas / V_dry. Hence **LHV_gas = CGE · F / V_dry**: with F fixed, CGE and gas LHV differ only through the dry-gas volume.
- Q = H_products(T) − H_in (`simulate_fuel`, `_products_enthalpy_kj`, `_feed_enthalpy_kj`). O-G4: Q⁺ = max(Q, 0).

**Dependence on the feed HHV (G1):**
- The composition, V_dry, X_C and LHV_gas do not depend on the HHV.
- An HHV error multiplies every CGE in a study by one factor, so it does not change the order of the candidates by CGE.
- An HHV error of δ MJ/kg (dry basis) shifts Q by −δ for every candidate, because the feed formation enthalpy is computed from HHV_daf·(1 − ash) = HHV_db.
- **Both approved objectives therefore depend on an estimated HHV:** CGE by a common factor, Q⁺ by a uniform shift. Rule 2 labels apply.
- Verified (§22.4, §22.5) with ±0.77 MJ/kg on the bagasse feed:
  - CGE changed by the factors 0.959251 and 1.044364, and Q by exactly ∓0.770;
  - the (CGE, Q⁺) Pareto set kept most of its members (Jaccard similarity 0.81–0.89 on the coarse grid).

**Why (CGE, Q⁺) and not (CGE, gas LHV).** From §22.5; these are model checks on grids, not optimization results.
1. **CGE and gas LHV barely conflict.** They differ only through V_dry, and conflict only on the carbon-rich side of the carbon boundary. Spearman rank correlation: 0.96 (air), 0.98 (oxygen), 0.99 (air + steam).
2. **With a heat limit, the (CGE, gas LHV) front is small and set by Q_max.** On dense grids, with Q_max from +2 to −1 MJ/kg as sensitivity probes:
   - **oxygen:** 1–4 front points, spanning at most 1.3 % of the feasible ranges;
   - **steam:** no feasible point for Q_max ≤ 0.5;
   - **air:** 6–24 points at 600–760 °C, 83–95 % of them leaving solid carbon. The LHV width shrinks from 33 % to 2 % of its feasible range as Q_max falls (coconut).
   - Because that front sits on the heat limit, an HHV error of ±0.77 MJ/kg replaced every front point (Jaccard similarity 0).
3. **CGE and Q⁺ conflict strongly** (Spearman 0.71–0.83 for air and oxygen): heat supplied from outside raises CGE.
   - The front has 102–112 points for air and oxygen, running from the no-external-heat point (690–750 °C) to 1200 °C.
   - Nearly all of it lies at the carbon boundary (X_C ≥ 0.99); about 1 % is at a grid bound.
   - Gas LHV rises along it: 5.7–9.4 MJ/Nm³ with air, 10.6–11.8 with oxygen.
4. **The (CGE, Q⁺) front is itself the sensitivity to a heat limit.** Each point is the best CGE for its heat demand. For the coconut feed with air: 0.847 at Q ≤ 0; 0.882 at ≤ 0.5; 0.908 at ≤ 1; 0.965 at ≤ 2; 1.099 unlimited. **So no Q_max has to be fixed before a study.**
5. **Other candidates (§22.5):**
   - carbon conversion: a front of 1–2 points;
   - dry-gas yield: rewards dilution (R-9);
   - gas HHV: redundant with LHV;
   - E_gas: the same ranking as CGE;
   - the pair (gas LHV, Q⁺): with air, every front point at a grid bound, with unconverted carbon;
   - H₂ yield: off-purpose (PD-1).
6. **Not computable by M4** without new equations or models: tar, methane number or knock resistance, Wobbe index, heating value of the gas–air mixture, engine efficiency or power, heat losses, oxygen-production energy, NH₃ and H₂S. CH₄ is computed, but equilibrium under-predicts it (M4 §7).

**What the front means (§22.7; model-derived, with one engineering note).**
- **Where the front lies.** Each front point is close to the smallest oxidant supply that converts all carbon at its temperature (X_C ≥ 0.99). External heat replaces heat from burning fuel inside the gasifier: with air, ER falls from about 0.3 to 0.13 as the temperature rises from 690 to 1200 °C.
- **Marginal gain from external heat.** Up to Q⁺ ≈ 3 MJ/kg, each MJ of external heat adds about 0.9–1.4 MJ of chemical energy to the gas (air and oxygen). Between 3 and 4 MJ/kg the gain is 0.3–1.0 MJ per MJ, and above 4 MJ/kg it is 0.02–0.5 MJ per MJ: the front flattens toward 1200 °C.
- **Gas quality.** Gas LHV rises along the front (air 5.7–9.4 MJ/Nm³), because less air dilutes the gas.
- **Engineering note.** Whether supplying heat pays off depends on its source, which M4 does not model. With a gain of about 1 MJ per MJ, heat made by burning product gas would roughly cancel the gain; heat from a waste-heat source would not.

**Caveats of the approved pair:**
- **Q is idealized.** M4 includes no heat losses, so a real gasifier needs more heat than Q. Ash sensible heat is excluded unless a heat capacity is entered, and sulfur oxidation is not modelled; M4's warnings state both effects.
- **CGE above 1.** CGE counts only the fuel's energy as input, so it exceeds 1 once enough heat is supplied (with air, from about Q⁺ ≈ 2 MJ/kg). M4 explains this in its result. An efficiency that counts the external heat would be a new definition and is not used.
- **Ties at Q⁺ = 0 (Rule 3).** All candidates that need no external heat tie on Q⁺. Only the one with the highest CGE stays on the front; Q⁻ is shown for each candidate.
- **The low-heat end lies at 690–750 °C,** the region where real gasifiers deviate most from equilibrium (M4 §7). The high-heat end lies at the 1200 °C bound and is flagged `at bound`.
- **External heat is a design option (Q11, answered 2026-12-01),** so the whole front is relevant. How much heat a plant can supply, from which source and at what cost is not modelled. A user who needs a heat limit can apply the optional C-G2.

### 4.5 Pyrolysis objectives (deferred with P1, PD-4; roadmap note)

| ID | Objective | Sense | Definition (source: direct `PyrolyzerResult`) |
|---|---|---|---|
| O-P1 | Char yield | max | Y_char at the end of the programme, kg per kg dry ash-free feed (`yields_daf`) |
| O-P2 | Gas yield | max | Y_gas, as above |
| O-P3 | Tar yield (condensate, including reaction water) | max | Y_tar, as above |
| O-P4 | Conversion | max | 1 − Y_wood, as above |
| O-P5 | Programme duration | min | End time of the M2 solution, `t_s[-1]`, in minutes |

Reported with every P1 candidate (R-18): the solid residue Y_char + Y_wood. Energy objectives would be excluded (D-OP-8): in M2, the char and tar heating values and heat capacities are constants supplied by the user (D-PY-1, D-PY-4).

## 5. Engineering constraints

Constraints are written as g(x) ≤ 0, with the threshold set per study. A candidate that violates any constraint is **infeasible**. It is kept in the archive with its violation, but never enters the Pareto set.

| ID | Constraint | Applies to | Form | Fixed scale s (R-11, D-OP-9) | v1 default |
|---|---|---|---|---|---|
| C-V | Model validity | All | Enforced by the bounds (§3) and the model's refusal (§8) | Fixed CV for refused and failed candidates (below); s_Q for graded G2 refusals (G2 only, G-3) | Always on |
| C-G1 | Minimum carbon conversion | G1, G2 | X_C,min − X_C ≤ 0 | 0.01 | Offered; on/off and threshold: D-OP-29 |
| C-G2 | Heat demand | G1 | Q − Q_max ≤ 0; optionally also Q_min − Q ≤ 0 (two-sided) | 1 MJ/kg dry fuel | Optional: the approved pair contains O-G4, which meets Rule 1. **Required only for a pair without O-G4.** Q_max: D-OP-29 |
| C-G3 | Minimum dry-gas LHV | G1, G2 | LHV_min − LHV_gas ≤ 0 | 0.1 MJ/Nm³ | Offered; threshold: D-OP-29 |
| C-P1, C-P2, C-P3 | Pyrolysis constraints | P1 | §23 | §23 | **Deferred with P1** (PD-4) |

**Thresholds without evidence get no default.** Until D-OP-29 is decided, the study form has no default for Q_max, X_C,min or LHV_min:
- C-G2 is off unless the user enters Q_max (the approved pair does not need it);
- C-G1 and C-G3 are off unless the user enters a threshold.

Every entered threshold is stored with the study.

**Heat limit together with O-G4 (§22.7; the refusal approved by the team on 2026-12-04).**
- When Q⁺ is an objective, C-G2 with Q_max ≥ 0 only cuts the front at Q⁺ ≤ Q_max. §22.7 found the constrained front identical to the unconstrained front cut there.
- With Q_max < 0, every feasible candidate has Q⁺ = 0. The second objective is then constant, and the study reduces to one candidate.
- **Approved (2026-12-04):** study creation refuses C-G2 with Q_max < 0 while O-G4 is an objective, with a field error that explains why.
- The two-sided form (Q_min ≤ Q) stays available to limit heat rejection.

**Constraint violation.** The violation passed to the search is CV = Σ max(0, g_j)/s_j, using the **fixed physical scales s_j** above. The scales do not depend on the thresholds, so a threshold of zero (for example Q_max = 0) is well defined. Under Deb's rules (§6), CV only ranks infeasible candidates against each other, so the scales cannot change which feasible candidates form the Pareto set. They affect the search's guidance, and the weighting when several constraints are violated at once.

**Fixed CV for refused and failed candidates (G-4).** It must rank every refused or failed candidate below every evaluated infeasible one. Its value is set after the scan: larger than the largest constraint violation the scan finds in the default box, with the margin stated in the scan record. **Set from the scan of 2026-12-04 (§3.4): 2100**, ten times the largest admissible violation in the default box (202.9, coconut shell (Jiang 2024) with oxygen), rounded up. The bound is computed per combination as (1 − min X_C)/0.01 + (Q_max − Q_min)/1 + (LHV_max − LHV_min)/0.1 over the scanned box: thresholds outside the scanned range of their quantity make every candidate, or none, feasible. Only one side of C-G2 can be violated at a time. The factor ten is a margin without a source (awaiting confirmation).

**Balance closure is not a constraint (R-10).** A failed closure means a model or solver defect, not an infeasible operating point. It is handled as an integrity failure (§8).

## 6. Search algorithms and configuration

**NSGA-II.** K. Deb, A. Pratap, S. Agarwal and T. Meyarivan, "A fast and elitist multiobjective genetic algorithm: NSGA-II", *IEEE Trans. Evol. Comput.* 6(2), 182–197 (2002), doi:10.1109/4235.996017 (bibliographic data checked through Crossref). It is used as implemented in **pymoo**, for every v1 study.
- **Dependency.** The `pyroverse_opt` package declares the optional dependency `pymoo==0.6.2` (extra `optim`), approved on 2026-12-04 (G-7). The installed version will be recorded with every study.
- **Selection:** non-dominated sorting with crowding distance. Infeasible candidates are ranked by Deb's feasibility rules: feasible beats infeasible, and two infeasible candidates are compared by CV.
- **Variation for continuous variables:** simulated binary crossover and polynomial mutation.
- **Operator settings.** **No values are chosen in this draft.** They are taken from the installed pymoo version's NSGA-II defaults, verified from its documentation or source at implementation time, and recorded in the study's `algorithm` record (D-OP-10).
- **Duplicates** are eliminated in the decision space.
- **Initial sampling:** Latin hypercube within the bounds, with the seed recorded (D-OP-10).

**Grid enumeration.** A uniform grid over the bounds at the approved resolution. Every grid point is evaluated and archived exactly like a search candidate.
- In v1 it is used only for the grid check of §11.4 (D-OP-7b).
- As the search method itself, it is kept for one-variable G2 studies (conditional).

**Batches (X-2).** Every rule that revision 3 stated "per generation" applies **per batch**:
- a batch is one NSGA-II generation, or one block of grid points of the same size as the population;
- after each batch, the handler writes the batch in one transaction, writes the heartbeat `last_progress_at` and the progress, checks the cancel flag, applies the abort rules and checks the budget.

**Objective count.** Exactly two in v1 (PD-8). NSGA-II is intended for two or three objectives.

## 7. Population, generations, seeds, budget and stopping

### 7.1 Settings

| Setting | Proposed default | Allowed range | Basis |
|---|---|---|---|
| Population size | 40 | 12–200 | D-OP-11 (no source; provisional) |
| Generations | 50 | 1–500 | D-OP-11 (no source; provisional) |
| Evaluation ceiling N_max | **Unresolved** (D-OP-11). Proposal: the §13 planning figure of 10,000 search evaluations | — | X-6; storage and convergence evidence needed |
| Evaluation cap | min(population × generations × repeats, N_max), further limited by the time budget (§7.3) | — | §7.3 |
| Seed | Given by the user, or drawn once and stored | 0 – 2³¹ − 1 | — |
| Independent repeats | 1 (optional, with different seeds) | 1–5 | D-OP-12; **the study budget covers all repeats** (X-9) |

When a study is created, population × generations × repeats ≤ N_max is enforced with a field error. Without this, the allowed ranges (up to 200 × 500 × 5) and the time budget (§7.2) could exceed the archive size that §13 assumes (X-6).

### 7.2 Time budget within the existing job architecture (PD-6, PD-7)

**Inspected facts (§22.4):**
- **The timeout setting.** `job_timeout_s` is 1800 s by default (`backend/app/core/config.py`) and can be changed with the environment variable `JOB_TIMEOUT_S`. `.env.example` gives 1800; `docker-compose.yml` sets it for neither the api nor the worker service.
- **How it reaches the job.** `rq_enqueue` passes this value as RQ's `job_timeout` for every job kind. It is read in the API process when the job is enqueued.
- **When RQ starts the clock.** RQ 3.0.1 starts the timeout when the work horse starts the job (`perform_job`: `job.started_at = now()`, then the death penalty). **Time spent waiting in the queue does not count.**
- **What happens at the timeout.** RQ raises `JobTimeoutException` inside the job. If the work horse is still working 60 s after the timeout, the parent worker kills it (`worker_classes.py`).

**Study budget:**
- T_study = min(1500 s, `job_timeout_s` − m). 1500 s is PD-7's 25 minutes; m is the safety margin.
- T_study covers the whole study: search, verification and writes.
- It is computed when the study is created, in the API process (the same settings `rq_enqueue` uses), and stored in the study's `algorithm` record. The worker uses the stored value, never its own settings.
- If `job_timeout_s` is lowered, T_study shrinks. If T_study cannot fit one batch plus its verification at the measured cost, study creation is refused with a field error.

**Safety margin m (G-1).** With the default timeout, m = 1800 − 1500 = **300 s are available.** The margin must cover, all measured on the deployment worker:
1. the overshoot of the last batch (the budget is checked before each batch, so at most one batch duration, writes included);
2. the final summary and flag writes;
3. the error of the verification-time estimate under cost variation. About 2× machine variation was observed during the project; the variance factor f is part of D-OP-13.

**The required margin is not known yet.** Whether 300 s suffices is unverified. The acceptance test at §20 step 9 measures items 1–3 on the deployment worker. The margin is accepted only if their sum, with f applied, is below m. m and f are constants of the optimization service, recorded with every study. Neither the job settings nor the existing configuration changes.

**The 25-minute target is not verified.** The indicative times of §7.4 are estimates. A G1 study at the default settings is estimated to need about 2 minutes plus verification; the budget limits larger studies.

### 7.3 Split of the budget: adaptive reserve (G-2)
After each batch, the handler computes the time needed to verify the current archive front:

R = (N_front · (1 + 2n) + N_grid) · c · f

where:
- N_front is the current front size;
- n is the number of decision variables;
- N_grid is the number of grid-check points (two-variable studies, §11.4);
- c is the mean measured wall time per evaluation over the completed batches, writes included;
- f is the cost-variance factor (D-OP-13).

**Rules:**
- **Stopping.** The search stops (status `stopped`, termination reason `budget`) when the elapsed time + one batch + R ≥ T_study. Because R is recomputed every batch, no front-size estimate is needed in advance (this replaces revision 3's "estimated front size").
- **Verification order:**
  1. re-evaluation of every Pareto candidate (§11.2); this is **mandatory and never skipped**;
  2. the grid check (§11.4);
  3. the local checks (§11.3).
- **If time runs out anyway:**
  - a check that is not performed is recorded per candidate as `not checked`, never omitted silently;
  - if the re-evaluation of the whole front cannot be completed, the study is `failed` with the reason "verification incomplete". The archive is kept, and no verified set is shown.

### 7.4 Indicative run times (to be re-measured on the deployment worker)

| Study | Evaluations | Estimated time |
|---|---|---|
| G1 | 2,000 | ≈ 2 min, plus verification |
| G2 (conditional, reference only) | 2,000 | ≈ 3–4 min |

These are estimates, not results.

### 7.5 Stopping (D-OP-12)
The search stops at whichever comes first:
1. the generation limit;
2. the evaluation cap;
3. the time budget (§7.3; status `stopped`; the archive is kept and verified);
4. an optional stagnation rule (relative hypervolume improvement below ε over k generations). It stays off in v1: ε and k are not decided (Q7c).

The reason is recorded as `termination_reason`.

### 7.6 Reproducibility
The same feed run, configuration, seed, code version and pymoo version must reproduce the identical archive and Pareto set. This holds only when the search ends by the generation limit or the evaluation cap. A search ended by the time budget depends on the machine's speed, and its record says so. The reproducibility test (§16 item 7) uses generation-limited studies.

## 8. Outcomes, infeasible candidates and failures

### 8.1 Outcomes

| Outcome | Cause | Treatment in the search | Stored |
|---|---|---|---|
| `ok` | Evaluated; every constraint satisfied; integrity checks passed | Feasible | Variables, objectives, reported quantities (Q, Q⁺, Q⁻, carbon conversion, V_dry, sulfur term), constraint values |
| `infeasible` | Evaluated; a constraint in §5 is violated | Ranked by CV | As above, plus CV |
| `refused` | The model refused the input (validity limit) | Ranked by a graded CV where the physics gives a magnitude (G2 only, §8.2), otherwise by the fixed CV (§5) | Field and message of the refusal |
| `failed` | Unexpected exception, **or an integrity failure**: the route check of §11.1 does not reproduce the direct call, or M3 `checks_passed` or the M5 audit does not close (R-10) | Fixed CV, and counted for the abort rules | Exception type and message (truncated), or the failing check; the trace goes to the log |

### 8.2 Graded refusals (G2 only; conditional, PD-3)
M4 refuses an adiabatic case only after computing the heat duty at both temperature limits (`equilibrium.py`, adiabatic branch). The evaluator obtains the same quantities with two specified-temperature M4 calls, at 600 °C and at 1200 °C. Both are existing physics.

This equivalence was verified on 2026-11-30 (§22.2). For two refused cases, the specified-mode Q(600 °C) was 0.1485 and 3.1456 MJ/kg. These match the values in M4's refusal messages (0.15 and 3.15 MJ/kg, printed to two decimals). The graded violation is:
- if Q(600 °C) > 0, the candidate needs heat even at the lower limit: CV = Q(600 °C)/s_Q;
- if Q(1200 °C) < 0, it is still exothermic at the upper limit: CV = −Q(1200 °C)/s_Q.

The scale s_Q is not set (G-3). It is decided as an enabling condition of G2. In v1 (G1 only), refusals are not expected inside the scanned bounds; any refusal gets the fixed CV.

### 8.3 Placeholders required by the search library (R-12a)
pymoo's problem interface is expected to require objective values for every evaluated candidate, including infeasible ones. This is to be confirmed on the installed version (§20 step 1); pymoo is not installed, so this draft does not rely on unverified details.
- For `refused` and `failed` candidates, the evaluator passes internal placeholder values.
- They are **never stored, reported or plotted**.
- Under Deb's rules, infeasible candidates are compared by CV only, so the placeholders should not affect selection. A test (§16 item 4) must show that changing them does not change the selected population. If it does, this section is revised before the search is merged.

### 8.4 Failure reporting and abort rules (R-12c)
- **No retry.** The models are deterministic, so a retry would give the same result.
- **Reporting.** Every `failed` candidate is reported with its location in the decision space. Pareto candidates whose neighbourhood (§11.3) contains a failed point are flagged `failure-adjacent`, because a cluster of failures can remove part of the true front without warning.
- **Abort rules (D-OP-14), per batch (X-2):**
  - the study stops with status `failed` if more than 25 % of the evaluations in one batch are `failed`, or if more than 5 % of all evaluations so far are `failed`;
  - this applies to search batches and to grid-check blocks;
  - `refused` candidates do not count: they mark the boundary of the model's domain.

  **The 25 % and 5 % values have no source.** They are provisional until the team accepts them, and are to be revisited when the scan shows the actual failure rate.

## 9. Multi-objective optimization and the Pareto front

**Archive.** Every evaluated candidate, grid point and neighbour is stored (§13), not only the final population.

**Pareto set.** The non-dominated set of **all feasible, archived** candidates, found by non-dominated sorting over the archive. Candidates with equal decision variables, after the duplicate rule, are counted once.

**Convergence reporting (R-22):**
- **During the run:** progress shows the completed evaluations, the current front size, and the counts of feasible, refused and failed candidates.
- **After the run:** the two-dimensional hypervolume history (one value per NSGA-II generation) is computed from the archive against one fixed reference point:
  - the reference point is the worst value of each objective over **all feasible archived candidates**, moved outward by a margin (D-OP-15);
  - objectives are normalized by the range of the feasible archive before the hypervolume is computed;
  - if the archive has no feasible candidate, no hypervolume is reported and the study is marked "no feasible candidate".

  The hypervolume is a progress indicator, not a quality claim.

**Presentation.** The front is drawn directly in two dimensions, with both axes in physical units. Axes that depend on an estimated HHV are labelled as estimated (Rule 2). For the approved pair, the plot is CGE against Q⁺, with gas LHV and Q⁻ shown for each candidate. Both axes depend on the feed HHV, so both are labelled when it is estimated.

## 10. ML surrogates

The architecture allows ML surrogates only inside their applicability domain, with final candidates re-verified by physics. **v1 uses no surrogate:**
- no gasification or pyrolysis ML model exists (M7, D-ML-8);
- every physics evaluation is cheap enough (§2) for a direct search.

The M7 HHV model is never used to supply a feed HHV, and ML predictions stay separate from physics calculations. A later surrogate would need its own MSD, a domain check for each candidate, and physics re-verification of every reported candidate.

## 11. Evaluation path, verification and the M5 audit

### 11.1 Two-call evaluation of every candidate (R-1)
**Step 1 — direct model call.** M4 `simulate`, with M4's own input semantics. It supplies all objectives and reported quantities.

**Step 2 — route call and audit**, on identical inputs:
- M3 route A, built with `pyroverse_sim.calc.route_for_gasification`;
- then the M5 audit (`calc.flowsheet_streams` and `calc.audit`) of that result.

**Step 3 — integrity checks.** The candidate is `failed` if any check fails:
- M3 `checks_passed` and the M5 audit `checks_passed` must hold;
- the quantities both calls report must agree: temperature, dry mole fractions, gas LHV, cold gas efficiency, carbon conversion, dry gas yield per kg, and the heat duty, where the M3 gasifier heat minus the sulfur term must equal M4's Q (as in the M5 adapter).
- **Tolerance:** relative 10⁻⁹ **or** absolute 10⁻⁹, whichever is larger (R-14). M4 rounds reported quantities to 10 decimals (`_q`), so a purely relative test would fail on small values (for example CH₄ ≈ 3·10⁻⁴) whenever the two paths round differently.
- **Verified at reference points on 2026-11-30 (§22.2):**
  - G1 air at 800 °C, ER 0.3; G1 steam at 850 °C, S/B 0.5; G2 air at ER 0.3; and a feed without a reported moisture. The two calls agreed exactly (difference 0) on every listed quantity, the heat duty included after the sulfur decomposition.
  - The M3 checks and the M5 audit passed in every case.

  The check therefore guards against future divergence; it adds no tolerance to today's results.

**No change to existing modules.** M3, M4 and M5 are called through their public functions and adapters. None is changed. The M5 audit runs on unsaved results exactly as it does for saved runs. Its saved-run reproduction check (`backend/app/services/calc.py`) is not needed during the search.

### 11.2 Re-evaluation of the Pareto set (D-OP-16)
After the search, every Pareto candidate is evaluated again with §11.1, as an **independent call with no shared cache** (R-23). Its objectives, reported quantities and constraint values must reproduce the archived values, within the same tolerance as §11.1. If they do not, it is marked `verification failed` and removed from the verified set.

This step is mandatory and comes first in the verification order (§7.3).

### 11.3 Interpretation checks on the Pareto set (R-14)
Each check produces a flag; none changes the set.
1. **Bound activity.** Every candidate with a variable at a search bound, within 0.1 % of the range, is flagged `at bound`. There the bound, not the physics, determines the optimum. The tolerance has no source (D-OP-17, G-5).
2. **Constraint activity (new in revision 4).** A candidate whose constraint value g_j lies within the same relative tolerance of zero, measured against its scale s_j, is flagged `at constraint`. It shows when a threshold, not the physics, places a candidate, for example under an optional C-G2 or C-G3. §22.5 found constrained fronts lying along the heat limit.
3. **Local non-dominance.** For each Pareto candidate, every variable is perturbed by ±δ of its range (D-OP-17), giving 2·n neighbours. They are evaluated with §11.1. If a feasible neighbour dominates the candidate, it is flagged `locally dominated`: the search had not converged there.
4. **Failure adjacency.** Candidates with a `failed` point within the δ-neighbourhood are flagged `failure-adjacent` (§8.4).
5. **Seed stability** (when repeats are run). The hypervolume of each repeat's front against the common reference point is reported, together with the share of each front that the union of the others does not dominate.
6. **Not checked.** A check skipped for lack of time is recorded as `not checked` (§7.3).

### 11.4 Grid check for two-variable studies (R-13)
For studies with two decision variables (G1 with air, oxygen or steam), an exhaustive grid is evaluated within the reserve, at the resolution D-OP-7(b) gives. Two quantities are reported:
- the inverted generational distance between the NSGA-II front and the grid's non-dominated set;
- whether any grid point dominates an NSGA-II Pareto candidate.

A study whose NSGA-II front is dominated by grid points is marked `search incomplete`, and the grid's non-dominated points are shown with it. The three-variable study (air + steam) has no grid check: only the local flags and optional repeats.

### 11.5 Status of the verified set
Only candidates that pass §11.2 are shown as the **verified Pareto set**, with their flags. Candidates that fail are shown separately, with the reason.

**Optional (D-OP-18).** A verified candidate can be saved as a normal `gasification` run with M4's input semantics, linked to its study.
- It then appears in Run history and Reports, in the M5 audit (which re-solves it from its stored inputs), and in the Digital Twin.
- M4 labels such a run's HHV-dependent values itself. The existing Reports page already marks values from an estimated HHV with its "Corr" badge and a statement (`ReportsPage.tsx`, inspected), so PD-5 holds for saved runs without changing Reports.
- A test confirms this (§16 item 11).

## 12. Backend architecture and API

**Package `pyroverse_opt`** (physics side; no web, database or ML imports, enforced by a boundary test like the one for `pyroverse_sim`):
- `problems.py`: study types, agents, variable catalogue (bounds from the model constants and the §3.4 scan), objectives, reported quantities, constraints with fixed scales. G2 and P1 are marked not enabled.
- `evaluate.py`: the two-call evaluation of §11.1 and outcome classification.
- `search.py`: the pymoo NSGA-II wrapper (seed, batches, budget and adaptive reserve) and grid enumeration for the grid check.
- `pareto.py`: non-dominated sorting of the archive and the post-run two-dimensional hypervolume.
- `verify.py`: §11.2–§11.4.

**Backend:**
- `schemas/optimize.py`, `services/optimize.py`, `api/v1/optimize.py`;
- the job kind `optimization_study`, registered by the one approved entry in `jobs/registry.py` (D-OP-27, §14.2);
- errors as RFC 9457 problem details with dotted field names (as in M3).

**API (proposed, under `/api/v1`):**

| Method and path | Purpose |
|---|---|
| `GET /optimize/catalog` | Study types (G2 and P1 shown as not enabled); agents; variables with model, validated and default bounds; objectives with their HHV dependence; constraints with scales; default algorithm settings; the measured evaluation cost and the maximum budget |
| `POST /optimize/studies` | Validate (§3, §4.2, §5, §7.1, §7.2), create the study and its job, and enqueue. Returns 202 with the study and job IDs. If the queue is unreachable, behave as the jobs API does: the job is recorded as failed, **the study is marked `failed`**, and 503 is returned (R-17) |
| `GET /optimize/studies` | List studies with status |
| `GET /optimize/studies/{id}` | Configuration, status, progress, counts, termination reason, budget record, hypervolume history (after the run), versions, flags summary, HHV labels. Reconciles a stale study (§14.7) |
| `GET /optimize/studies/{id}/candidates` | The archive, filterable by front, verified status, flag or batch; paginated |
| `POST /optimize/studies/{id}/candidates/{cid}/run` | Save a verified candidate as a normal run (only if D-OP-18 is approved) |
| `POST /optimize/studies/{id}/cancel` | Set the study's cancel flag (§14.6) |

**Single-state evaluation in the Digital Twin (added 2026-12-04 at the user's request; MSD `digital-twin.md` D-DT-11).** `POST /api/v1/twin/objectives` evaluates the approved pair (O-G1, O-G4) and any constraint thresholds the user enters for **one** gasifier state shown in the twin. It uses `pyroverse_opt.evaluate` (§11.1) and `G1Problem.classify` (§5), and returns the Rule 2 / §15 labels. It refuses states outside G1 (route other than A, steam agents, adiabatic mode, other pressure or agent temperature, D-OP-28). It runs **no search**, stores nothing, and adds no job kind, table or migration; none of the step 4–7 decisions is anticipated. The backend therefore declares `pyroverse-opt` as a dependency (the backend image already installed it).

## 13. Database (migration 0004, written only after approval)

The migration adds two new tables only. **The `jobs` table is not changed** (PD-6). JSON columns use the existing `JsonType`: JSON in the SQLite backend tests, JSONB on PostgreSQL (`db/models/run.py`; R-24).

### `optimization_studies`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | |
| `name` | varchar(200) | |
| `study_type` | varchar(10) | `G1` in v1; `G2` and `P1` reserved |
| `status` | varchar(20), indexed | `queued`, `running`, `verifying`, `completed`, `stopped`, `cancelled`, `failed` (§14.8) |
| `feed_run_id` | uuid, foreign key to `simulation_runs`, on delete restrict | No endpoint deletes runs today, so this is a database-level safeguard (R-25) |
| `hhv_provenance` | varchar(40) | `measured` or `estimated_correlation`; drives the study-level label (PD-5) |
| `config` | JsonType | Agent, feed basis, variables and bounds (with their kind), fixed inputs, objectives with sense, constraints with thresholds and scales, scan coverage of the feed and fixed inputs |
| `algorithm` | JsonType | Method, population size, generations, operators with recorded parameter values, sampling, seed, repeats, evaluation cap and ceiling, T_study, margin m, variance factor f, measured cost c, stopping rules |
| `model_versions` | JsonType | M1, M3, M4 and M5 model IDs and versions |
| `code_version` | varchar(64) | `git describe`, as for runs and jobs |
| `pymoo_version` | varchar(30) | |
| `job_id` | uuid, foreign key to `jobs`, on delete set null | |
| `cancel_requested` | bool, default false | Cooperative cancel (D-OP-19) |
| `last_progress_at` | timestamptz | Heartbeat written after **every batch in every phase**: search, grid check, re-evaluation and neighbour checks (X-3) |
| `n_evaluations`, `n_feasible`, `n_refused`, `n_failed` | int | |
| `termination_reason` | text | |
| `hypervolume_history` | JsonType | Values and reference point (after the run) |
| `summary` | JsonType | Front size, verified count, flag counts, grid check result |
| `error` | JsonType | |
| `created_at`, `started_at`, `finished_at` | timestamptz | |

### `optimization_candidates`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid, primary key | |
| `study_id` | uuid, foreign key to `optimization_studies`, on delete cascade, indexed | |
| `ordinal` | int | Evaluation order; unique together with `study_id` |
| `batch` | int, indexed together with `study_id` | NSGA-II generation, or grid-check block (with `source` = `grid`) |
| `source` | varchar(10) | `search`, `grid`, `neighbour`, `reeval` |
| `variables` | JsonType | Physical units |
| `objectives` | JsonType | Named values, physical units, sense, provenance label (Rule 2) |
| `reported` | JsonType | Q, Q⁺, Q⁻, carbon conversion, V_dry, sulfur term, with provenance labels |
| `constraints` | JsonType | Values, thresholds, scales, CV |
| `outcome` | varchar(20) | `ok`, `infeasible`, `refused`, `failed` |
| `failure` | JsonType | Field, message, exception type or failing integrity check |
| `rank` | int | Non-domination rank over the feasible archive |
| `on_front` | bool, indexed together with `study_id` | |
| `flags` | JsonType | `at bound`, `at constraint`, `locally dominated`, `failure-adjacent`, `not checked` |
| `verified` | bool, nullable | |
| `verification` | JsonType | Largest differences on re-evaluation, M5 audit summary |
| `run_id` | uuid, foreign key to `simulation_runs`, on delete set null | Set when the candidate is saved as a run |
| `created_at` | timestamptz | |

**Size.** At most N_max search candidates per study (§7.1), plus grid, neighbour and re-evaluation points, each a few hundred bytes of JSON. The bytes per candidate are to be measured.

## 14. Background jobs within the existing architecture (PD-6)

### 14.1 Reused unchanged
- The `jobs` table and its statuses: `queued`, `running`, `succeeded`, `failed`.
- `execute_job` (status, progress, result and error recording).
- `rq_enqueue` with the global `job_timeout_s`.
- The single RQ worker on the queue `default`.
- `POST /api/v1/jobs`, `GET /api/v1/jobs/{id}` and `GET /api/v1/jobs/{id}/events`.
- `JobContext.report`.
- The jobs panel.

**None of these is modified.** No per-kind timeout (D-OP-13), no new job status (D-OP-19), no hiding of kinds (D-OP-20) and no separate queue or worker (D-OP-22). The only addition is one new entry in `jobs/registry.py` (D-OP-27, §14.2).

### 14.2 Registering the new job kind (D-OP-27, decided 2026-12-01)

**Decision.** Exactly one new entry in `backend/app/jobs/registry.py` registers `optimization_study`, under the seven restrictions recorded in §0.

**Why the entry is necessary** (inspected, §22.4 and §22.6):
- The worker (`app.workers.worker`) runs every job through `app.jobs.runner.execute_job`, which looks the kind up in `app.jobs.registry.REGISTRY`.
- The worker process learns kinds only through that import chain (`runner` imports `registry`). A kind registered anywhere else is unknown to the worker: `execute_job` would raise `KeyError` and record the job as failed.
- Registration through `registry.py` is the extension the module's own docstring names: "Modules register their own kinds (gasification sweeps, optimization, model training) as they are built."

**What the entry is:**
- one call of the existing `register` with a `JobKind` (name `optimization_study`, a description, a params model holding the study ID, and the handler);
- the params model and the handler are defined in the optimization code and imported by the entry. **The import statement this needs is treated as part of the one entry;** the team is asked to confirm this reading (§24);
- nothing else in `registry.py` changes, and `biomass_batch` stays exactly as it is;
- the module that holds the params model and handler imports neither `app.jobs.runner` nor `app.jobs.registry`, so the registration creates no import cycle. Studies are enqueued from the API layer through the existing enqueuer, as `api/v1/jobs.py` does.

**Registration is not an architecture change.**

| Unchanged: the job architecture | Added: the registration |
|---|---|
| `JobKind`, `JobContext` and `register` | One `JobKind` value passed to the existing `register` |
| `execute_job`: status, progress, result and error recording | — |
| `rq_enqueue`, the queue `default` and the global `job_timeout_s` | — |
| The single worker (`app.workers.worker`) and its container | — |
| The `jobs` table and its statuses | — |
| The jobs API and its event stream | The new kind is listed by `GET /api/v1/jobs/kinds`, as every registered kind is |
| The existing kind `biomass_batch` | — |

An architecture change would alter an item in the left column. None is altered.

**Effects of registration under the existing behaviour:**
- **Generic submission.** The generic `POST /api/v1/jobs` accepts the new kind, as it accepts every registered kind. The handler guard (D-OP-20, §14.3) refuses a submission that does not match a queued study; such a job ends `failed` with the guard's message.
- **Jobs panel.** The panel shows the kind by its raw name, `optimization_study`, because its label map (`frontend/src/features/jobs/JobsPanel.tsx`) knows only `biomass_batch`. A readable label would need a one-line change to that existing component. It is not part of D-OP-27 and is not proposed.
- **An existing test conflicts with registration (D-OP-30).** `backend/tests/test_jobs.py:14` asserts that the kinds listed are exactly `["biomass_batch"]`. With a second kind registered, that assertion fails, although nothing about `biomass_batch` changes. D-OP-27 permits no other file change, so updating that expectation needs its own decision. **Resolved below** (approved on 2026-12-01).

**Resolution of D-OP-30: proposed in revision 7, approved by the team on 2026-12-01, not yet implemented.**
- **The change.** Line 14 of `backend/tests/test_jobs.py`, in `test_kinds_are_listed_with_param_schemas`, changes its expected list from `["biomass_batch"]` to `["biomass_batch", "optimization_study"]`. Nothing else in the file, and no other test, changes.
- **Why it is the smallest safe change** (verified, §22.8):
  - It is one line, and the assertion stays exact and ordered. It still fails if a kind is missing or an unexpected kind appears.
  - Line 15 still checks that the first kind's params schema has `samples`. Because the exact list puts `biomass_batch` first, line 15 keeps testing `biomass_batch`.
  - No other test depends on the set of kinds. With a stand-in registration, the full backend suite gave 135 passed and 1 failed, and that failure was line 14.
- **Order requirement.** `GET /api/v1/jobs/kinds` lists kinds in registration order, because `REGISTRY` is a dictionary filled by `register`. The one approved entry (D-OP-27) is therefore placed after the `biomass_batch` section of `registry.py`, so `biomass_batch` stays first.
- **Alternatives considered:**
  - an order-independent set comparison, plus a lookup by name for line 15: 2–3 changed lines, robust to order, but larger. Not recommended;
  - a membership-only check (`"biomass_batch" in names`): rejected, because it would no longer detect an unexpected kind. That would weaken the test.
- **Scope.** Tests of the new kind's own behaviour (its params schema, the guard, the handler) are new M8 tests (§16 item 10), not part of this edit.

**Why the test adjustment is not an architecture change:**
- It changes one expected value in a test, not code. No module of the job framework changes, and neither do the `jobs` table, the queue, the worker, the global timeout, the jobs API or the kind `biomass_batch`.
- The test keeps checking the same property: that `GET /api/v1/jobs/kinds` lists exactly the registered kinds, with their params schemas. Only the expected content follows the one approved registry entry.
- Every other jobs test passes unchanged with the extra kind registered (§22.8): lifecycle, invalid params, unknown kind, queue outage, handler crash, event stream, and unknown job.

### 14.3 Handler
The kind's parameters are the study ID. The handler:
1. **Guard (R-16).** Proceeds only if the study exists, is `queued`, and its `job_id` equals the running job. The generic `POST /api/v1/jobs` accepts any registered kind, so this guard keeps a direct submission from re-running a study and duplicating its candidates. If `cancel_requested` is already set, the study becomes `cancelled` and the handler returns.
2. Measures the evaluation cost on the worker with a few evaluations (§14.7 item 5), and runs the search in batches.
3. After each batch: writes the batch in one transaction, the heartbeat and the progress; checks the cancel flag, the abort rules and the budget (§6, §7.3).
4. **Before every write, checks that the study is still `running` or `verifying`.** If a reconciliation has marked it `failed` meanwhile (§14.7), it stops without writing (X-3).
5. Runs §11.2–§11.4 (status `verifying`), still in batches with heartbeats.
6. Writes the summary and returns the study status as the job result.

### 14.4 Progress
- After every batch, `JobContext.report(progress, message)` is called. Progress is the larger of the share of the evaluation cap and the share of T_study used. Example messages:
  - "generation 12 of 50 · front 9 · feasible 412 of 480";
  - "verifying: re-evaluated 9 of 9 · grid 300 of 625".

  Messages carry the "estimated feed HHV" note when it applies (PD-5).
- **The existing 15-minute stream limit.** `GET /api/v1/jobs/{id}/events` closes after `max_s` (default 900 s) with a `timeout` event, and the existing jobs panel (`useJobEvents`) then closes its stream. For a study longer than 15 minutes, **the existing panel can stop updating live.** This is existing behaviour, and it is not changed.
- **How the new page works around it.** The new Optimization page uses the existing parameter (`max_s` up to 3600 s), re-subscribes after a `timeout` event, and polls `GET /optimize/studies/{id}`. None of this changes the jobs API.

### 14.5 Failure
- **Exceptions.** On any exception, including RQ's `JobTimeoutException`, the handler writes the study as `failed` with the reason, keeps the archive written so far, and **re-raises**. `execute_job` then records the job as `failed`, unchanged.
- **Abort rules** (§8.4) end the same way.
- **Queue unavailable.** When study creation finds the queue unreachable, the study is marked `failed` (R-17).

### 14.6 Cancellation (D-OP-19)
- **Setting the flag.** `POST /optimize/studies/{id}/cancel` sets `cancel_requested` on the study (a new table, not `jobs`).
- **A running study** stops after the current batch. The archive so far is verified within the remaining budget, the study becomes `cancelled`, and the handler returns normally. The job is then `succeeded`, because the `jobs` table has no `cancelled` status; its result records `{"study_status": "cancelled"}`.
- **A queued study** stays in the RQ queue until the worker takes it. The guard then ends it immediately as `cancelled`.

### 14.7 Timeout, lost worker and the single worker
1. **Timeout.** Normally the study budget of §7.2–§7.3 stops the search and verification before the timeout. If the timeout is reached anyway, §14.5 applies.
2. **Lost worker.** No handler code runs in three cases, which leave the job and the study `running`:
   - the parent kills the work horse 60 s after the timeout (for example when a long native call delays the signal);
   - the container restarts;
   - the worker runs out of memory.

   When a study is read, it is reconciled: if it is `running` or `verifying` and `last_progress_at` is older than the lost-worker threshold, it is marked `failed` with "worker lost". The threshold is a multiple of the measured batch duration, with a floor (D-OP-21).
   - **The values are unresolved.** Revision 3 proposed 10× and 5 min, without a source.
   - Because the heartbeat is now written in every phase, a long verification is not mistaken for a lost worker (X-3).
   - The job record is not changed by M8.
3. **Single worker.** A study occupies the only worker for up to T_study (25 minutes by default). Other jobs, for example `biomass_batch`, wait. This is a consequence of PD-6 and PD-7 that the team must accept (§24).
4. **Queue wait.** Time in the queue is outside the RQ timeout and outside T_study. The interface shows queued time separately.
5. **Cost variance.** The evaluation cost depends on the machine (about 2× variation observed). The cap and the reserve use the cost measured on the worker at the start of each study and updated each batch, never the development-machine figures.

### 14.8 Study and job status mapping (R-15g)

| Study status | Job status | Meaning |
|---|---|---|
| `queued` | `queued` | Waiting for the worker |
| `running`, `verifying` | `running` | |
| `completed` | `succeeded` | Search and verification finished |
| `stopped` | `succeeded` | Time budget reached; archive verified |
| `cancelled` | `succeeded` | Cancel flag honoured; the job result says so |
| `failed` | `failed` | Abort rule, exception, timeout or unreachable queue. After a lost worker the study is `failed` while the job record may stay `running` (not changed by M8) |

## 15. Interface: Scenario comparison page

The page today (SCN-08) compares up to four saved **biomass** runs. M8 adds an **Optimization** section in the existing design, with no redesign:

1. **Study setup:**
   - the feed run (a saved M1 run), with its moisture basis (§3.1) and HHV provenance. An estimated HHV is labelled before the study starts (PD-5);
   - the study type: G1, with G2 and P1 shown as not enabled;
   - the agent (D-OP-28);
   - variable bounds, shown next to the validated, model-accepted and default bounds from `/optimize/catalog`;
   - **two objectives** (PD-8), defaulting to the approved pair (D-OP-26), with Rule 1 enforced;
   - constraints and thresholds, with no default where none is approved (§5);
   - algorithm settings with defaults, the seed, the 25-minute maximum budget and the estimated run time.
2. **Progress** in the section itself (§14.4), plus the existing jobs panel, and a cancel button.
3. **Results:**
   - the two-dimensional Pareto front;
   - the hypervolume history;
   - the grid check result (two-variable studies);
   - a candidate table with variables, both objectives (CGE and Q⁺), Q, Q⁻, gas LHV, carbon conversion and V_dry, outcome, flags and the verification badge.
4. **Actions:** save a verified candidate as a run (D-OP-18), then open it in Reports, the Digital Twin or Engineering calculations. Comparing saved candidates side by side would need the comparison to accept gasification runs (Q10, deferred).

**Labels on every result:**
- "optimum of the equilibrium model";
- "not experimentally validated";
- **"estimated feed HHV"** at study level, and on every value Rule 2 marks: CGE, Q, Q⁺, Q⁻, C-G2, the axis title, the exports (PD-5);
- for oxygen studies, **"the energy to produce the oxygen is not counted"** at study level and in the exports (D-OP-28, 2026-12-04; §4.4 item 6);
- the meanings of the §11.3 flags.

## 16. Testing and scientific validation strategy (v1)

1. **Robustness scan (§3.4).** Run, documented in this MSD, and used to set the default bounds and the fixed CV **before** the search code is merged.
2. **Problem definitions:**
   - bounds equal the model constants and the scanned region;
   - each objective equals the direct model output (relative 10⁻¹²);
   - Q⁺ and Q⁻ follow their definitions, including the tie of Rule 3;
   - exactly two objectives are accepted;
   - Rule 1 is enforced at study creation (a pair without O-G4 needs C-G2 with Q_max);
   - if the §5 rule is approved, C-G2 with Q_max < 0 is refused while O-G4 is an objective;
   - thresholds without an approved default are required inputs;
   - population × generations × repeats ≤ N_max is enforced.
3. **Evaluation and outcomes:**
   - the two-call cross-check agrees on reference points, including the sulfur decomposition of Q;
   - an injected disagreement and an injected audit failure are classified `failed`;
   - a feed without a reported moisture gives M4's dry-feed results and carries M4's warning;
   - the abort rules trigger at their thresholds, per batch, in search and in grid-check blocks.
4. **Placeholders.** Changing the placeholder objective values of infeasible candidates does not change the selected population (§8.3).
5. **Optimizer wiring.** NSGA-II runs through the wrapper on standard analytic benchmark problems with known Pareto fronts from pymoo's test-problem library (for example ZDT1 and ZDT2). The front must come within an approved inverted-generational-distance threshold (Q7b). This tests the wiring only, not the physics, and uses no data.
6. **Physics cross-check against exhaustive search.** For each two-variable G1 agent, the NSGA-II front is compared with a fine grid of the same model, as in §11.4, against approved thresholds (Q7b).

   **Acceptance rule for items 5 and 6 (Q7b, decided 2026-12-04): the reference-resolution rule.**
   - Both objectives are scaled to [0, 1] by the minimum and maximum of each objective over the **reference front**.
   - The reference front's resolution r is the mean Euclidean distance, in that scaled space, between neighbouring reference points ordered along the first objective.
   - The test passes when IGD(NSGA-II front → reference front), in the same scaled space, is **at most r**: the NSGA-II front is as close to the reference as the reference can resolve.
   - **Amended by the team on 2026-12-08, after the audit rerun of §21.3:** the test passes when **IGD⁺** (Ishibuchi et al. 2015: for minimisation, the distance from a reference point r to a front point f is ‖max(f − r, 0)‖), in the same scaled space, is at most r. Plain IGD counts reference points that the front strictly dominates as error, so on the G1 oxygen carbon-boundary ridge a better search scored worse. The reference front, the scaling and r are unchanged. Plain IGD is still computed and reported.
   - **Definition (as implemented in `pyroverse_opt.pareto.scaled_igd`).** F is the NSGA-II front and R the reference front, both as minimisation pairs (−CGE, Q⁺).
     - Scaling, per objective k, over R: x̃ₖ = (xₖ − minᴿ xₖ) / (maxᴿ xₖ − minᴿ xₖ); a zero span is replaced by 1.
     - Resolution: r = (1 / (|R| − 1)) · Σᵢ ‖ρ̃ᵢ₊₁ − ρ̃ᵢ‖₂, with R ordered by the first objective; r = 0 when |R| = 1.
     - Modified distance (Ishibuchi, Masuda, Tanigaki and Nojima, *Modified distance calculation in generational distance and inverted generational distance*, EMO 2015, LNCS 9019, 110–125, doi:10.1007/978-3-319-15892-1_8): d⁺(ρ, f) = ‖max(f̃ − ρ̃, 0)‖₂, the maximum taken per component.
     - IGD⁺(F, R) = (1 / |R|) · Σ_{ρ ∈ R} min_{f ∈ F} d⁺(ρ, f).
     - **Pass: IGD⁺(F, R) ≤ r** (inclusive). An empty F fails; an empty R never passes.
   - **Rationale.** d⁺ ≤ d for every pair, and d⁺ = 0 when f weakly dominates ρ, so IGD⁺ counts only how far the front falls short of each reference point; gaps in coverage are still penalised. IGD⁺ is weakly Pareto-compliant (Ishibuchi et al. 2015); plain IGD is not, and on the G1 oxygen carbon-boundary ridge it rose as the search improved (§21.3).
   - **Diagnostic.** Plain IGD, its pass flag (`passed`), the number of reference points the front strictly dominates, and IGD⁺ with `passed_igd_plus` are all still computed and reported. Stored study summaries keep both flags.
   - References: item 5, pymoo's analytic Pareto front of ZDT1 and ZDT2 (`problem.pareto_front()`, its default sampling, recorded with the result); item 6, the non-dominated set of the exhaustive grid at the scan resolution of D-OP-7(a) (T 5 °C × ER 0.01), per feed and agent.
   - The rule has no factor or number chosen by hand. The algorithm settings used by the tests are those approved at step 4, recorded with each result.
7. **Reproducibility.** The same seed and inputs give the identical archive and front, for generation-limited studies (§7.6).
8. **Verification:**
   - re-evaluation reproduces the archived values;
   - a deliberately altered archive entry is detected as `verification failed`;
   - each flag of §11.3 is triggered on a constructed case, including `at constraint` and `not checked`.
9. **Separation.** `pyroverse_opt` has no web, database or ML imports. No optimization path imports `pyroverse_ml`.
10. **Backend:**
    - API tests, including field errors and the 503 path (study marked `failed`);
    - the job guard refuses a second submission for the same study;
    - a small study with the **smallest allowed population** and two generations is executed through `execute_job`. This resolves X-7: revision 3 used a population of 8, below the allowed range;
    - a simulated `JobTimeoutException` leaves the study `failed` with its archive kept, and the job `failed`;
    - the budget derivation is tested with a reduced `job_timeout_s` set in the test only;
    - cancellation of a queued and of a running study, and the status mapping of §14.8;
    - a stale study (heartbeat older than the threshold) is reconciled as `failed`, and a study in a long verification phase is not;
    - the existing jobs and biomass-batch tests pass. The only expected difference is the kind-list assertion of `test_jobs.py:14`, handled as D-OP-30 decided: the expected list becomes `["biomass_batch", "optimization_study"]`;
    - the registry holds `biomass_batch` unchanged plus `optimization_study`, and importing `app.jobs.runner` (the worker's import chain) registers the new kind;
    - the migration round trip and an additive OpenAPI check, both **run locally**: CI has never run because there is no remote (R-27).
11. **HHV labelling (PD-5).** For a feed with an estimated HHV, the label appears at study level and on CGE, Q, Q⁺, Q⁻, C-G2, the front axis and the exports. A candidate saved as a run shows the "Corr" label in the existing Reports page. For a measured HHV, no estimate label appears.
12. **Frontend.** Component tests with a mocked API.
13. **Browser workflow.** Run a small G1 study on the running system:
    - progress is shown;
    - the front, the table values and the flags equal the API;
    - verified badges and the HHV labels appear;
    - a candidate saved as a run (if approved) opens elsewhere;
    - there are no console errors.
14. **Budget acceptance (§20 step 9).** On the deployment worker:
    - measure the margin components of §7.2;
    - run one study configured to use the full 25-minute budget;
    - confirm it ends `stopped` or `completed` before T_study + m with its front verified.

    Until this passes, the 25-minute target is unverified.
15. **Regressions.** The M1–M7 browser workflows and the full test suites.

**Scientific status.** These tests verify the implementation against the model and against exhaustive search. They are **not experimental validation**; none exists for M4 (D-7).

## 17. Assumptions, limitations and risks

**Assumptions:**
1. The model is deterministic: the same input gives the same output, so no noise handling is needed.
2. One feed, one agent and one pressure per study. The feed analysis is taken as exact; its uncertainty is not propagated.
3. Objectives and constraints are model outputs under M4's stated assumptions (M4 §6), with the one transformation Q⁺ defined in §4.1.

**Limitations:**
- **Equilibrium limit.** M4 is an equilibrium limit. Real downdraft gasifiers produce more CH₄, tar and char (M4 §7). The search will exploit model idealizations, so G1 optima are thermodynamic bounds, not reactor or engine set points. The `at bound` and `at constraint` flags make bound- and threshold-limited optima visible.
- **Unvalidated bounds.** The ER, S/B and pressure limits are model-accepted, not validated (§3.0). The defaults rest on the robustness scan (§3.4), not on experiments.
- **Approved pair.** Q is idealized: no heat losses, with ash heat and sulfur as M4 warns. CGE exceeds 1 once enough external heat is supplied. Both objectives depend on the feed HHV (§4.4).
- **Estimated HHV.** It rescales CGE by a common factor and shifts Q⁺ uniformly. Under ±0.77 MJ/kg, the (CGE, Q⁺) Pareto set kept most of its members (Jaccard similarity 0.81–0.89, §22.5). Results are labelled (PD-5), but their accuracy is that of the correlation.
- **No engine model.** No engine requirement, such as a minimum LHV, is documented in the repository (D-OP-29).
- **G1 energy.** G1 decouples temperature from the energy balance. Results are meaningful only with the heat demand (§4.2–§4.3).
- **No validation.** No experimental validation exists (D-7).

**Risks:**

| Risk | Mitigation |
|---|---|
| pymoo compatibility with the installed numpy 2.5 and Python 3.12 is unverified | Check before installation, after approval (G-7) |
| The 25-minute budget and the 300 s margin are unverified on the deployment host (D-3 undecided) | Measured cost per study, adaptive reserve, acceptance test (§7.2, §16 item 14) |
| Timeouts and lost workers | §14.5, §14.7 |
| A 25-minute study blocks the single worker | Accepted consequence of PD-6 (§24); queued time shown |
| The existing jobs panel stops live updates after 15 minutes | The Optimization section re-subscribes and polls (§14.4) |
| NSGA-II carries no convergence guarantee | Hypervolume, grid check (§11.4), local flags, optional seed repeats |
| Solver failures in parts of the domain | Robustness scan (§3.4), integrity failures, failure-adjacency flags and abort rules (§8.4) |
| Results may be read as plant recommendations | Labels (§15); this section |

## 18. Decisions: status in revision 8

Status values:
- **Settled** — by a project decision (§0) or a team instruction.
- **Deferred** — out of v1.
- **Proposed** — a stated default awaiting team sign-off. **It is not approved.**
- **Unresolved** — evidence or a team ruling is needed.

"Blocks" names the §20 step that cannot start without it.

| ID | Decision | Status | Current proposal or outcome | Blocks |
|---|---|---|---|---|
| D-OP-1 | v1 study types | **Settled** (PD-2, PD-3, PD-4) | G1 enabled; G2 conditional, disabled; P1 deferred | — |
| D-OP-2 | Search method by problem size | Proposed | NSGA-II for all G1 studies; grid check for two-variable studies; grid enumeration only for one-variable G2 studies (conditional) | Step 4 |
| D-OP-3 | Integrated route D | **Deferred** (team instruction, revision 4) | §23 | — |
| D-OP-4 | Pressure | **Decided** (team, 2026-12-04) | Fixed per study at 101.325 kPa, the only value offered in v1 (D-OP-28) | — |
| D-OP-5 | ER and S/B margins inside the open model limits | **Decided** (team, 2026-12-04) | ER 0.01–0.99 as the outer scan box (S/B does not apply: no steam agent in v1); defaults from the scan; narrowed further if Q2 provides a cited range | — |
| D-OP-6 | P1 final temperature above 400 °C | **Deferred** (PD-4) | §23 | — |
| D-OP-7 | Grid resolution, **split (X-1)** | (a) **Decided** (team, 2026-12-04); (b) Proposed | (a) Scan resolution: **T in 5 °C steps × ER in 0.01 steps** (precedent: M4's 5 °C sweep; ER 0.01 is five times finer than the 0.05 step at which §22.4 already located the carbon boundary). (b) Grid-check resolution: the largest uniform grid whose cost fits the grid-check share of the reserve (§7.3); the minimum acceptable resolution is unresolved | (a) Step 2; (b) Step 4 |
| D-OP-8 | Pyrolysis energy objectives | **Deferred** (PD-4) | §23 | — |
| D-OP-9 | Fixed constraint scales and the fixed CV | **Approved** (scales; team, 2026-12-04; provisional, no source); fixed CV **set from the scan** (2100, 2026-12-04; margin awaiting confirmation) | §5 scales, which have no source. Fixed CV = 10 × the largest admissible violation in the scanned box, rounded up (§3.4, G-4). s_Q deferred with G2 (G-3) | Step 3 |
| D-OP-10 | Operator parameters and initial sampling | Proposed | Installed pymoo defaults, verified and recorded; Latin hypercube. Values reviewed after step 1 | Step 4 |
| D-OP-11 | Population, generations and evaluation ceiling | Proposed (40 / 50, provisional); **Unresolved** (N_max) | N_max proposed at the §13 planning figure of 10,000; evidence needed: the measured storage per candidate and the evaluation counts at which §16 item 6 passes | Step 4 |
| D-OP-12 | Repeats and stopping | Proposed | 1 repeat (up to 5), budget per study shared by the repeats (X-9); stagnation off (ε and k deferred) | Step 4 |
| D-OP-13 | Timeout, budget, margin and variance factor | **Settled in part** (PD-6: global timeout only; PD-7: T_study ≤ 1500 s). **Unresolved:** whether the 300 s margin suffices, and the factor f | Evidence: measurement on the deployment worker (§7.2, §16 item 14) | Step 9 (release); the code takes m and f as recorded parameters |
| D-OP-14 | Abort thresholds | **Approved** (team, 2026-12-04; provisional, no source) | Per batch (X-2): 25 % per batch, 5 % cumulative. No source; revisit after the scan | Step 3 |
| D-OP-15 | Hypervolume reference margin | Proposed | 10 % (no source), reported with the value; two-dimensional | Step 5 |
| D-OP-16 | Re-evaluation scope | Proposed | The whole Pareto set, mandatory, first in the verification order (§7.3) | Steps 4–5 |
| D-OP-17 | Flag tolerances | Proposed | δ = 1 % of each range; at-bound and at-constraint tolerance 0.1 % (G-5). No source | Step 5 |
| D-OP-18 | Save verified candidates as runs | Proposed | Yes, on user request, linked to the study. Decide before the migration (`run_id`) | Step 6 |
| D-OP-19 | Cancellation | **Settled** (PD-6) | Cancel flag on the study, checked per batch; `jobs` unchanged | — |
| D-OP-20 | Protection against direct job submission | **Settled** (PD-6) | Handler guard only | — |
| D-OP-21 | Lost-worker threshold | Proposed (structure); **Unresolved** (values) | A heartbeat in every phase (X-3). Threshold = a multiple of the measured batch duration, with a floor; the multiplier and floor are not chosen | Step 7 |
| D-OP-22 | Worker and queue | **Settled** (PD-6) | Shared queue `default`, single worker. Consequence to accept: §24 | — |
| D-OP-23 | Heat in G1 | **Settled** with D-OP-26 | Q⁺ = max(Q, 0) is objective 2 (O-G4); Q⁻ reported; C-G2 optional | — |
| D-OP-24 | Estimated feed HHV | **Settled** (PD-5) | Allowed and labelled throughout (Rule 2, §15) | — |
| D-OP-25 | G2 with steam alone | **Deferred** into the G2 enabling conditions (PD-3) | §3.2 | — |
| **D-OP-26** | **v1 default objective pair** | **Approved (team, 2026-12-01; reconfirmed after §22.7)** for the pair. **Approved 2026-12-04:** no other pairs in v1; refuse C-G2 with Q_max < 0 while Q⁺ is an objective (§5) | **Maximize CGE (O-G1) and minimize the external heat demand Q⁺ (O-G4).** Gas LHV reported, and available as C-G3 (§4.4, §22.5, §22.7) | — (other pairs: step 3) |
| **D-OP-27** | **Registration of `optimization_study` under PD-6** | **Settled** (team, 2026-12-01) | Exactly one new entry in `jobs/registry.py`, under seven restrictions (§0, §14.2). Its import statement counts as part of the entry (to be confirmed, §24) | — |
| **D-OP-28** | **G1 agents and fixed-input settings in v1** (scan conditions, G-6) | **Decided** (team, 2026-12-04) | Air and oxygen; 101.325 kPa; agent at 25 °C; scan feeds: the five cited library records. Steam and air + steam not offered in v1. Oxygen studies state that oxygen-production energy is not counted (§0, §3.1, §3.4, §15) | — |
| **D-OP-29** | **Constraint thresholds:** Q_max (C-G2), X_C,min and on/off (C-G1), LHV_min (C-G3) | **Unresolved.** All three are optional with the approved pair | Evidence: the plant's heat-supply design (Q_max); the engine's fuel specification, from manufacturer data or a cited source (LHV_min); the conversion requirement (X_C,min). Until then, no defaults: thresholds are user inputs (§5) | Not blocking, provided the thresholds are user inputs; any default needs this decision |
| **D-OP-30** | **Existing test that expects a single job kind** | **Settled** (team, 2026-12-01; proposed in revision 7) | `backend/tests/test_jobs.py:14` asserts the kind list equals `["biomass_batch"]`; registering the new kind makes it fail. Options: update that one expectation to the new kind list (a test change only, with no change of behaviour), or another approach the team names. Change line 14 to expect `["biomass_batch", "optimization_study"]`, with no other test change; registry entry placed after `biomass_batch` (§14.2, §22.8) | — (applied at step 7) |

## 19. Questions: status in revision 8

1. **Q1. Which objectives matter for the intended use?** **Answered by PD-1:** engine gas for energy generation. The pair itself is D-OP-26, approved on 2026-12-01.
2. **Q2. Is there a team-approved, cited range for ER and S/B** narrower than the model limits? **Open.** Not blocking: without one, the defaults rest on the scan alone and the interface says so; a later cited range can only narrow them.
3. **Q3. Heating-rate and hold-time bounds for P1.** **Deferred with P1** (PD-4).
4. **Q4. Which gasifying agents should v1 offer?** For G1: **answered on 2026-12-04: air and oxygen** (D-OP-28). For G2 steam alone: an enabling condition of G2 (PD-3, §3.2).
5. **Q5. The deployment host (D-3) and the acceptable run time.** Run time **answered by PD-7** (25 minutes). The host is **open**; it is needed for the step 9 measurement (D-OP-13).
6. **Q6. Can the existing jobs code change?** **Answered by PD-6: no**, with one exception decided under D-OP-27 (2026-12-01): one new entry in `jobs/registry.py` registers the optimization job kind.
7. **Q7. Threshold values:**
   - (a) C-P1 and C-P2: **deferred with P1**;
   - (b) the inverted-generational-distance criteria of §16 items 5 and 6: **answered on 2026-12-04: the reference-resolution rule** (§16), fixed before any test runs;
   - (c) the stagnation parameters ε and k: **deferred** (stagnation off);
   - (d) the G1 constraint thresholds: now D-OP-29.
8. **Q8. Three-objective studies in v1?** **Answered by PD-8: no**, two objectives.
9. **Q9. Should G studies accept a feed without a measured HHV?** **Answered by PD-5: yes, labelled.**
10. **Q10. Should Scenario comparison be extended** to gasification runs, so that saved candidates can be compared side by side? **Open; deferred.** It would change a completed page.
11. **Q11. Is supplying external heat to the gasifier a design option for the engine-gas plant?** **Answered by the team on 2026-12-01: yes.** The whole (CGE, Q⁺) front is therefore relevant. The heat source, the amount available and its cost are not modelled; the optional C-G2 can limit the heat in a study (§4.4).

## 20. Implementation sequence for v1 (after approval)

0. **Approvals.** Every decision marked "Blocks" for the step being started (§18). D-OP-26, D-OP-27 and D-OP-30 were decided on 2026-12-01; G-7, D-OP-28, D-OP-4, D-OP-5, D-OP-7(a), Q7(b) and the step-3 proposals on 2026-12-04, which clears steps 1 to 3. Steps 1–3 are done: pymoo 0.6.2 installed (§22.9), the scan passed (§3.4, §21.1), and the G1 core with its tests is in `packages/pyroverse_opt`. Steps 4 to 7 still wait for the decisions listed in §24. Before step 7, the reading that the D-OP-27 entry's import statement is part of the one entry still needs confirmation (§24).
1. **pymoo.** With approval (G-7): confirm compatibility with numpy 2.5 and Python 3.12, then install the approved version and record it.
2. **G1 robustness scan (§3.4)** under D-OP-28 and D-OP-7(a). Record it in this MSD; fix the default bounds and the fixed CV from it. This is an acceptance gate: no search code is merged before it passes.
3. **`pyroverse_opt` core:**
   - the G1 problem catalogue: two objectives, Rule 1, and the Rule 2 / PD-5 labels;
   - the two-call evaluator with the M5 audit;
   - outcome classification, and the per-batch abort rules;
   - tests: §16 items 2–4, 9 and the package part of item 11.
4. **Search:**
   - the NSGA-II wrapper with batches, the time budget, the adaptive reserve and the ceiling;
   - grid enumeration for the grid check;
   - tests: items 5–7.
5. **Pareto analysis and verification** (§9, §11.2–§11.4), with the item 8 tests.
6. **Database.** Migration 0004 and the models: new tables only; `jobs` unchanged.
7. **Backend:**
   - schemas, service and API;
   - the `optimization_study` kind, registered with the one approved entry in `jobs/registry.py` (D-OP-27, §14.2), with its guard, status mapping, failure, timeout and cancellation handling, heartbeat and stale reconciliation;
   - item 10 tests;
   - the approved D-OP-30 test expectation change (line 14 of `test_jobs.py`);
   - regenerate OpenAPI and the frontend types.
8. **Interface.** The Scenario comparison Optimization section, with item 12 tests and the interface part of item 11.
9. **Running system:**
   - update the backend image with the new dependency;
   - re-measure the evaluation costs on the deployment worker;
   - budget and margin acceptance (item 14; D-OP-13);
   - browser workflow (item 13);
   - M1–M7 regressions (item 15).
10. **Records.** Complete this MSD with the results as obtained (§21), and update the README and the decision log.
11. **Commit only when the user asks.**

**Conditional step (not v1 unless the team enables G2, PD-3).** G2 enablement:
- the G2 robustness scan;
- s_Q and graded refusals (§8.2);
- one-variable grid enumeration as the search;
- the steam-alone decision (D-OP-25, Q4);
- G2 tests: the graded violation equals Q at the limit divided by s_Q, and the steam-alone feasible corner of §3.2 is reproduced if offered;
- team approval.

**Removed from v1 (PD-4).** P1: route B evaluation, O-P1 to O-P5, C-P1 to C-P3, and their tests. They are kept as roadmap notes (§23).

## 21. Results

Steps 1–8 are implemented and verified (2026-12-05). Real measured results from `pyroverse_opt` (pymoo 0.6.2, Python 3.12.10, Cantera 3.2.0) and the backend/frontend suites are recorded below.

### 21.1 G1 robustness scan (2026-12-04)

Conditions: D-OP-28, D-OP-4, D-OP-5, D-OP-7(a) (§3.4). Every feed HHV is the Channiwala & Parikh estimate, so CGE and Q are estimated values (Rule 2). Code: `gasification.equilibrium.gibbs_0d 1.0.0`, pyroverse_opt 0.0.1, Python 3.12.10, Windows 11, 7 processes; wall time 4133 s. The mean of 240 ms per evaluation is inflated by contention: other work shared the 4-core machine during the scan. It is **not** the step-9 cost measurement (D-OP-13). `points.csv.gz` (7.1 MB) holds every point; a rerun with the same code reproduces every value.

Checks per combination (two-call difference: largest scaled difference, tolerance 10⁻⁹):

| Feed | Agent | Points | Outcomes | Max post-check (kJ/mol) | Max element residual | Max two-call difference (quantity) | Route checks and audits |
|---|---|---|---|---|---|---|---|
| Rice husk (Paethanom 2012) | air | 11,979 | 11979 ok | 7.6e-11 | 1.9e-10 | 5.0e-11 (y_dry CO) | all closed |
| Rice husk (Paethanom 2012) | oxygen | 11,979 | 11979 ok | 3.0e-11 | 7.5e-11 | 5.0e-11 (y_dry N2) | all closed |
| Coconut shell (Jiang 2024) | air | 11,979 | 11979 ok | 3.8e-10 | 2.1e-10 | 5.0e-11 (y_dry CO) | all closed |
| Coconut shell (Jiang 2024) | oxygen | 11,979 | 11979 ok | 7.9e-11 | 3.7e-11 | 5.0e-11 (y_dry H2) | all closed |
| Coconut shell (Nunes 2021) | air | 11,979 | 11979 ok | 2.7e-10 | 2.3e-10 | 5.0e-11 (y_dry CO) | all closed |
| Coconut shell (Nunes 2021) | oxygen | 11,979 | 11979 ok | 1.9e-10 | 3.7e-11 | 5.0e-11 (y_dry CO) | all closed |
| Bagasse (Nunes 2021) | air | 11,979 | 11979 ok | 7.7e-10 | 2.4e-10 | 5.0e-11 (y_dry CH4) | all closed |
| Bagasse (Nunes 2021) | oxygen | 11,979 | 11979 ok | 1.8e-10 | 2.8e-11 | 5.0e-11 (y_dry CH4) | all closed |
| Pine sawdust (Zhang 2022) | air | 11,979 | 11979 ok | 7.2e-11 | 1.8e-10 | 5.0e-11 (y_dry N2) | all closed |
| Pine sawdust (Zhang 2022) | oxygen | 11,979 | 11979 ok | 8.9e-11 | 5.1e-11 | 5.0e-11 (y_dry N2) | all closed |

Objective ranges and the grid front (non-dominated grid points for max CGE, min Q⁺; r is the Q7(b) reference resolution; the last column is the largest violation any admissible thresholds can give, §5):

| Feed | Agent | CGE range | Q range (MJ/kg) | Share Q ≤ 0 | Gas LHV range (MJ/Nm³) | Min X_C | Grid front: points, at a grid bound | Front CGE | Front Q⁺ (MJ/kg) | Front min X_C | Reference resolution r | Largest admissible CV |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Rice husk (Paethanom 2012) | air | 0.012–1.072 | -9.37 to 3.58 | 65% | 0.05–11.49 | 0.397 | 202, 1 | 0.853–1.072 | 0.00–3.39 | 0.9916 | 0.0081 | 187.6 |
| Rice husk (Paethanom 2012) | oxygen | 0.012–1.071 | -11.29 to 3.54 | 74% | 0.21–11.90 | 0.396 | 220, 1 | 0.904–1.071 | 0.00–2.80 | 0.9920 | 0.0073 | 192.1 |
| Coconut shell (Jiang 2024) | air | 0.012–1.003 | -14.67 to 4.34 | 69% | 0.05–11.35 | 0.351 | 160, 1 | 0.861–1.003 | 0.00–3.95 | 0.9911 | 0.0102 | 196.9 |
| Coconut shell (Jiang 2024) | oxygen | 0.012–1.003 | -17.59 to 4.28 | 77% | 0.24–11.84 | 0.350 | 160, 1 | 0.910–1.003 | 0.00–2.80 | 0.9912 | 0.0100 | 202.9 |
| Coconut shell (Nunes 2021) | air | 0.012–1.082 | -12.49 to 4.88 | 65% | 0.05–11.40 | 0.415 | 196, 1 | 0.854–1.082 | 0.00–4.67 | 0.9912 | 0.0082 | 189.4 |
| Coconut shell (Nunes 2021) | oxygen | 0.012–1.082 | -15.04 to 4.83 | 74% | 0.23–11.78 | 0.414 | 218, 1 | 0.904–1.082 | 0.00–4.00 | 0.9915 | 0.0073 | 194.1 |
| Bagasse (Nunes 2021) | air | 0.012–1.072 | -13.44 to 4.97 | 67% | 0.05–11.38 | 0.420 | 184, 1 | 0.862–1.072 | 0.00–4.73 | 0.9920 | 0.0087 | 189.8 |
| Bagasse (Nunes 2021) | oxygen | 0.012–1.072 | -16.15 to 4.92 | 75% | 0.24–11.76 | 0.419 | 193, 1 | 0.904–1.072 | 0.00–4.02 | 0.9919 | 0.0081 | 194.4 |
| Pine sawdust (Zhang 2022) | air | 0.012–1.003 | -13.67 to 4.08 | 69% | 0.05–11.40 | 0.356 | 168, 1 | 0.861–1.003 | 0.00–3.68 | 0.9919 | 0.0099 | 195.7 |
| Pine sawdust (Zhang 2022) | oxygen | 0.012–1.003 | -16.38 to 4.03 | 77% | 0.23–11.89 | 0.355 | 164, 1 | 0.910–1.003 | 0.00–2.62 | 0.9921 | 0.0100 | 201.5 |

CGE above 1 occurs where external heat is supplied (Q > 0): CGE counts only the fuel's LHV as input (§4.4, §22.5).

### 21.2 NSGA-II implementation & verification results (2026-12-05)

Implemented modules: `packages/pyroverse_opt/src/pyroverse_opt/{pareto.py, search.py, verify.py}`, Alembic migration `0004_optimization.py` (`optimization_studies`, `optimization_candidates`; `jobs` table unchanged per PD-6), `backend/app/{db/models/optimization.py, schemas/optimize.py, services/optimize.py, api/v1/optimize.py}`, single D-OP-27 entry `optimization_study` in `backend/app/jobs/registry.py`, single D-OP-30 expectation line in `backend/tests/test_jobs.py:14`, and `frontend/src/features/scenarios/OptimizationSection.tsx`.

- **Analytic benchmarks (§16 item 5, `pop_size=100, n_gen=200, seed=42`, pymoo 0.6.2 SBX prob=0.9 η=15, PM prob=0.9 η=20, LHS):** Both ZDT1 and ZDT2 pass the Q7(b) scaled Euclidean reference-resolution rule (`IGD <= r`).
- **Real G1 physics cross-check against the 11,979-point scan grid (§16 item 6, sugarcane bagasse Nunes 2021, `pop_size=40, n_gen=50, seed=42`, 2,000 real two-call M4 + M3 route A + M5 audit evaluations):**
  - **Air:** `IGD = 0.00779 <= r = 0.00866` (PASS); dominance-aware `IGD+ = 0.00117` (Ishibuchi et al., 2015); 214 NSGA-II front points vs 184 grid front points; **133/184** discrete scan points strictly dominated by continuous NSGA-II; 0 failed evaluations; wall time `292.6 s`.
  - **Oxygen:** `IGD = 0.00837` vs `r = 0.00814`, fails the original Q7(b) (`IGD > r`); **passes Q7(b) as amended 2026-12-08: `IGD+ = 0.00099 <= r`** (see §21.3); 236 NSGA-II front points vs 193 grid front points; **139/193** discrete scan points strictly dominated by continuous NSGA-II (continuous points along the sharp carbon-boundary ridge beat the discrete `0.01`-ER grid by up to `0.0276` in scaled objective space, which increases undirected Euclidean `IGD` even as true convergence improves); 0 failed evaluations; wall time `223.6 s`.
- **Reproducibility, verification & interpretation flags (§16 items 7–8):** Exact archive/front reproducibility for same seed verified; tampering on archived CGE caught as `verification failed`; all five §11.3 flags (`at bound`, `at constraint`, `locally dominated`, `failure-adjacent`, `not checked`), deadline-triggered `verification incomplete`, cooperative cancellation, and batch/cumulative abort rules verified (`packages/pyroverse_opt`: 42/42 passed).
- **Backend, migration & frontend (§16 items 10–12):** Migration `0004` passed full scratch-DB round-trip (`upgrade head` → `check` → `downgrade base` → `upgrade head` → `check`) and applied additively to live PostgreSQL preserving all 97 `simulation_runs`. End-to-end study execution via `execute_job`, R-16 duplicate-job guard, 503 queue-outage handling, cooperative cancel, simulated timeout, stale-worker reconciliation (leaving `jobs` untouched), Rule 2 / PD-5 estimated-HHV labelling, and D-OP-18 save-candidate-as-run → M5 audit + M6 Digital Twin all pass (`backend/tests/test_optimize.py`: 7/7 passed; `OptimizationSection.test.tsx`: passed).

### 21.3 Audit rerun of §16 item 6 for oxygen (2026-12-08)

**Why.** The 2026-12-05 record and test marked oxygen PASS using IGD⁺ after it failed the decided rule (Q7(b): IGD ≤ r). The audit of 2026-12-08 restored the decided assertion in `packages/pyroverse_opt/tests/test_search_and_verify.py` and reran the cross-check. Same feed (sugarcane bagasse, Nunes et al. 2021, HHV estimated), same reference front (non-dominated set of the 2026-12-04 scan, T 5 °C × ER 0.01, 193 points), same `scaled_igd`.

| Run | Evaluations (stop) | IGD | r | Original Q7(b): IGD ≤ r | IGD⁺ | Amended Q7(b): IGD⁺ ≤ r | Grid points the search strictly dominates | IGD share from those points | IGD share from grid points not reached |
|---|---|---|---|---|---|---|---|---|---|
| Air, 40 × 50, seed 42 (test) | 2,000 (generations) | 0.00779 | 0.00866 | pass | 0.00117 | pass | 133/184 | — | — |
| Oxygen, 40 × 50, seed 42 (test) | 2,000 (generations) | 0.00837 | 0.00814 | **fail** | 0.00099 | pass | 139/193 | — | — |
| Oxygen, 40 × 50, seed 1 | 2,000 (generations) | 0.00891 | 0.00814 | **fail** | 0.00134 | pass | 137/193 | 0.00696 | 0.00195 |
| Oxygen, 40 × 50, seed 2 | 2,000 (generations) | 0.00893 | 0.00814 | **fail** | 0.00099 | pass | 136/193 | 0.00721 | 0.00172 |
| Oxygen, 40 × 50, seed 7 | 2,000 (generations) | 0.00916 | 0.00814 | **fail** | 0.00138 | pass | 132/193 | 0.00744 | 0.00172 |
| Oxygen, 80 × 100, seed 42 | 6,240 (time budget, 883 s, run in parallel with other jobs) | 0.00907 | 0.00814 | **fail** | 0.00023 | pass | 166/193 | 0.00866 | 0.00041 |

The test values reproduce the 2026-12-05 record exactly (deterministic). Every oxygen run fails Q7(b); seed 42 is the closest of four seeds.

**Where the excess comes from.** IGD is the mean, over reference points, of the scaled distance to the nearest front point. About 80 % of it (95 % in the larger run) comes from grid points that the NSGA-II front strictly dominates: the search found better operating points than the grid, and IGD counts their distance as an error. Grid points the front does not reach contribute 0.0017–0.0020 at the default budget and 0.00041 in the larger run, well below r. The largest single distances (0.021–0.028) are all dominated grid points at 885–985 °C and ER 0.12–0.15, on the carbon-boundary ridge, where the 0.01 ER step of the grid is coarse.

**Consequence.** Under Q7(b) as decided, a better search scores worse: quadrupling the budget improved IGD⁺ fourfold (0.00099 → 0.00023) and made IGD worse (0.00837 → 0.00907). The oxygen case cannot be made to pass by searching harder. The rule assumes the grid is at least as good as the search everywhere, which does not hold on this ridge.

**Status before the decision.** §16 item 6 **fails for oxygen** under the decided rule; the test fails accordingly. A team decision is needed (added to §24): keep Q7(b) and accept that oxygen does not pass; adopt IGD⁺ (Ishibuchi et al. 2015, weakly Pareto-compliant), which scores only shortfalls; or refine the reference grid on the ridge so it resolves what the search finds. No option is applied here.

**Decision (2026-12-08, by the team): adopt IGD⁺ with the same r** for §16 items 5 and 6 (Q7(b) amended, §16). Under the amended rule every run above passes: air IGD⁺ 0.00117 ≤ 0.00866; oxygen IGD⁺ 0.00023–0.00138 ≤ 0.00814 for all four seeds and both budgets. Applied in `packages/pyroverse_opt/tests/test_search_and_verify.py` (items 5 and 6). `scaled_igd` still returns both `passed` (IGD) and `passed_igd_plus`, so stored study summaries keep their meaning. The in-study grid check (§11.4, D-OP-7(b)) decides its status by dominance and is unaffected; the Optimization section now shows IGD⁺ next to IGD.

**Verification after the team decision (2026-12-08).** Machine: the development laptop with the Docker stack running; other containers idle; mean G1 evaluation 0.11–0.16 s, measured before the run.

| §16 item | Case | Settings and evaluations | IGD⁺ | r | IGD⁺ ≤ r | Plain IGD (diagnostic) | Time |
|---|---|---|---|---|---|---|---|
| 5 | ZDT1 | 100 × 200, seed 42: 20,000 analytic evaluations (no physics model; N_MAX bounds studies, not this wiring test) | 0.00241 | 0.01494 | pass | 0.00245 (≤ r) | 5 s |
| 5 | ZDT2 | as ZDT1 | 0.00233 | 0.01494 | pass | 0.00257 (≤ r) | 4 s |
| 6 | Air | 40 × 50, seed 42: 2,000 two-call evaluations, all 50 generations; 0 failed | 0.00117 | 0.00866 | pass | 0.00779 (≤ r); 133/184 reference points strictly dominated | 300 s |
| 6 | Oxygen | 40 × 50, seed 42: 2,000 two-call evaluations, all 50 generations; 0 failed | 0.00099 | 0.00814 | pass | 0.00837 (> r); 139/193 reference points strictly dominated | 232 s |

Both physics runs are within the 1,500 s study budget (PD-7) and N_MAX = 10,000. The extra oxygen seeds and the 4× budget run in the table above also pass the amended rule.

Tests: `packages/pyroverse_opt` **47/47 in one run**: the 42 existing tests plus 5 IGD⁺ boundary tests in `tests/test_pareto.py` (zero on the reference; zero for a front that dominates the reference while plain IGD exceeds r; inclusive boundary at r, ±10⁻⁹ relative; only the shortfall counted, gaps still penalised, and IGD⁺ ≤ IGD for 200 random fronts; empty front, empty reference and single-point reference). Air and oxygen use the same assertion. No test was skipped or loosened otherwise: the test still requires a complete 50-generation run, no failed evaluation and at least 5 front points. Regressions, each suite run alone: backend 198/198 (optimization API, jobs, M0–M8 acceptance, workflows); `pyroverse_sim` 233/233; `pyroverse_ml` 33/33; frontend 163/163 (26 files, including the Optimization section showing IGD⁺), type check clean, production build passes. A first attempt ran all suites in parallel on this 8 GB machine; memory ran out (0.5 GB free), Vitest crashed and 10 backend workflow tests failed; each suite passed when rerun alone.

**Limitations.**
1. **Load sensitivity.** The cross-check requires a complete 50-generation run. The adaptive verification reserve (§7.3) stops a study early when the mean evaluation exceeds about 0.36 s near the end of 2,000 evaluations. Under heavy machine load on 2026-12-08 (other containers at 64–88 % CPU, about 4× slower evaluations) the air search stopped on the budget and the test failed before its IGD⁺ check. Run the physics cross-check on a quiet machine or in CI.
2. **Scope.** One feed (sugarcane bagasse, Nunes et al. 2021, with the estimated HHV), two agents, one seed in the test (three more seeds and a 4× budget checked once for oxygen, §21.3), reference grid T 5 °C × ER 0.01.
3. **What IGD⁺ shows.** IGD⁺ is weakly Pareto-compliant; it measures shortfall from the reference front, not spread beyond it. Points the search finds beyond the grid's resolution are not checked against a finer reference.
4. **Verification, not validation.** The check compares NSGA-II with an exhaustive search of the same equilibrium model. No experimental optimum exists; the M4 model itself deviates strongly from experiments (`docs/validation/m4-gasification-equilibrium.md`).
5. The 25-minute budget is not measured on a deployment worker (D-OP-13; no deployment host, D-3).

**Outstanding team approvals (not changed by this decision).** D-OP-2, -7(b), -10, -11, -12 and -16 (search method, operators, population, generations and N_max, repeats, re-evaluation scope, grid-check rule), which include the 40 × 50 and 100 × 200 settings used by these tests; D-OP-15 and -17 (hypervolume margin, flag tolerances); **D-OP-18 (saving candidates as runs)**; D-OP-21 (lost-worker multiplier and floor); the D-OP-27 detail; the PD-6/PD-7 consequences; the D-OP-29 thresholds; the margin factor ten in the fixed CV; D-OP-13. **M8 is not accepted until these are approved.**

Script and per-run outputs (fronts, worst reference points): kept outside the repository (audit scratch files); the decomposition is recomputable from any front with `scaled_igd`'s distances.

## 22. Review record

### 22.1 Independent review of revision 1 (2026-11-30)

Every finding of the review is addressed. R-6 and R-8 were revised again in revision 3 after verification (§22.2).

| Finding | Severity | Correction in revision 2 |
|---|---|---|
| R-1 Objectives not available from the route result | Critical | Two-call evaluation (§11.1); objectives from the direct result (§4); costs updated (§2, §7) |
| R-2 Signed heat duty rewarded heat rejection | Critical | Q⁺ = max(Q, 0) objective, Q⁻ reported (§4.1, §4.3); D-OP-23 |
| R-3 Bounds were model-accepted, not validated | Important | Kinds of bound (§3.0); robustness scan gate (§3.4, §20 step 2) |
| R-4 Pyrolysis bands incomplete | Important | Fitted, investigated and kinetic-control bands (§2, §3.3); C-P3, D-OP-6 |
| R-5 P1 recommended but not runnable | Important | P1 conditional on Q3 (§1, §3.3, D-OP-1). Revision 4: P1 deferred (PD-4) |
| R-6 Feed basis ambiguous | Important | Revision 3: no feed-rate input; M4 semantics through `route_for_gasification`, moisture included when reported, otherwise dry with M4's warning; verified (§3.1, §11.1, §22.2) |
| R-7 Heat rule limited to one objective | Important | Rule 1 covers every G1 study (§4.2) |
| R-8 G2 with steam alone always refused | Important | **Finding partly incorrect.** Revision 3: verification found a narrow feasible corner (S/B 5, steam at 1000 °C). Steam alone is governed by D-OP-25; revision 4: an enabling condition of G2 (§3.2) |
| R-9 Dry-gas yield rewards N₂ dilution | Important | Objective dropped (§4.1) |
| R-10 Balance closure used as a constraint | Important | Integrity failure (§5, §8.1, §11.1) |
| R-11 Constraint scaling by threshold | Important | Fixed physical scales (§5); D-OP-9 |
| R-12 Placeholders, flat refusals, hidden failure clusters | Important | §8.2–§8.4; tests §16 items 3–4 |
| R-13 NSGA-II excessive for one or two variables | Important | Size rule (§1); grid enumeration and grid check (§6, §11.4); D-OP-2 |
| R-14 Verification not rigorous enough | Important | Two-call cross-check, combined tolerance, bound, local and failure flags, seed stability (§11) |
| R-15 Timeout risks | Important | Budget, reserve and derived cap (§7); status mapping, timeout handling, lost-worker reconciliation, single worker, cost variance (§14). Revision 4: per-kind timeout excluded (PD-6) |
| R-16 Direct job submission could re-run a study | Important | Handler guard (§14.3); D-OP-20 |
| R-17 Queue-unavailable path | Important | 503 path marks the study failed (§12) |
| R-18 Conversion constraint off for pyrolysis | Important | C-P1 on by default; solid residue reported (§4.5, §23) |
| R-19 Missing dry-LHV fallback | Minor | §4.1 O-G1 |
| R-20 HHV-dependence labelling | Minor | Rule 2 (§4.2); revision 4: throughout results and reports (PD-5) |
| R-21 Carbon conversion flat as an objective | Minor | Constraint only (§4.1, §5) |
| R-22 Hypervolume reference undefined | Minor | Post-run reference from the feasible archive (§9); D-OP-15 |
| R-23 "Fresh process" impractical | Minor | Independent call without shared cache (§11.2) |
| R-24 JSONB versus JsonType | Minor | §13 |
| R-25 Delete restriction is database-level only | Minor | §13 |
| R-26 M1 model ID | Minor | §2 |
| R-27 CI never run | Minor | §16 item 10 |

### 22.2 Verification of revision 2 against the code (2026-11-30)

Each check ran the existing, unchanged models or read the source. Nothing was modified.

| Claim checked | Method | Result | Effect on this MSD |
|---|---|---|---|
| Two-call agreement (§11.1): direct M4 vs route A built with `route_for_gasification`, including heat duty after removing the sulfur term | Ran G1 air (800 °C, ER 0.3), G1 steam (850 °C, S/B 0.5), G2 air (ER 0.3), and a feed without a reported moisture | Identical on every compared quantity (difference 0); M3 checks and M5 audit passed | Confirmed; verification note added (§11.1) |
| P1 route B vs direct M2 | Ran the programme 25 → 375 °C, 10 K/min, 30 min hold | Gas and char flows identical; M3 checks passed | Confirmed (kept for the deferred P1, §23) |
| M2 result fields used by P1 | Inspected `PyrolyzerResult` | `yields_daf` has wood, gas, tar and char; `t_s[-1]` equals ramp + hold (65.0 min) | Confirmed (§4.5) |
| M2 temperature bands | `kinetics.py` and `unit.py` | Fitted 325–385, investigated 300–400, kinetic control below 450; refusals below 300 and above 450; warning outside the fitted range; warning when more than 5 % of the conversion lies outside it | Confirmed (§2, §3.3) |
| Graded G2 violation equals M4's own Q at the limit (§8.2) | Two refused adiabatic cases vs specified-mode Q(600 °C) | 0.1485 and 3.1456 MJ/kg vs the refusal messages' 0.15 and 3.15 | Confirmed; note added (§8.2) |
| "G2 with steam alone is always refused" (revision 2) | 18 combinations per feed (S/B 0.01–5; steam 150, 500, 1000 °C), two feeds | **Not true.** One feasible case per feed: S/B 5, steam 1000 °C (635.0 °C and 668.3 °C) | Corrected: D-OP-25 and §3.2 |
| M4 test coverage (§3.0) | `test_gasification.py` (physics and API) and M4 §8 | ER 0.12, 0.25, 0.3; S/B 0.5, 0.8; refusals at ER ≥ 1; a 121-temperature sweep at ER 0.12 (air, one feed) | Corrected (§3.0) |
| Feed without a reported moisture | Ran with `moisture_ar` absent | M4 and route A agree; treated as dry with M4's warning | Corrected (§3.1, §4.1, §15) |
| RQ timeout behaviour (§14.7) | rq 3.0.1 source (`timeouts.py`, `worker_classes.py`) | `SIGALRM` death penalty raises `JobTimeoutException` (an `Exception`) inside the job; the parent kills the work horse 60 s past the timeout | Corrected and made precise (§14.7) |
| Generic job submission (§14.3) | `api/v1/jobs.py` | Accepts any registered kind; on queue failure records the job failed and returns 503 | Confirmed (§12, §14.3) |
| pymoo behaviour (§6, §8.3) | Not checkable: pymoo is not installed (by instruction) | — | Stated as expectations to be confirmed at §20 step 1 |

### 22.3 Decision review of revision 3 and its resolution in revision 4

**Conflicts.**

| ID | Conflict found in revision 3 | Resolution in revision 4 | Status |
|---|---|---|---|
| X-1 | D-OP-7 waited for the cost re-measurement (step 9, host undecided), but the scan (step 2) needs a resolution first | D-OP-7 split: (a) scan resolution, offline and not budget-bound; (b) grid-check resolution derived from the reserve (§18) | Resolved in structure; (a) values unresolved, blocks step 2 |
| X-2 | Rules stated per generation were undefined for grid evaluation | Batches defined (§6); every per-generation rule applies per batch (§6, §8.4, §13, §14) | Resolved |
| X-3 | `last_progress_at` written per generation only, so a long verification could be reconciled as "worker lost" while the worker still writes | Heartbeat in every phase (§13); handler checks the study status before each write (§14.3) | Resolved in structure; threshold values unresolved (D-OP-21) |
| X-4 | D-OP-24 duplicated Q9 | Both settled by PD-5 | Resolved |
| X-5 | Chain D-OP-1 ← D-OP-25 ← Q4, and D-OP-1 ← Q3 | PD-2, PD-3 and PD-4 settle D-OP-1; D-OP-25 and the G2 part of Q4 became G2 enabling conditions; Q3 deferred with P1 | Resolved |
| X-6 | §13 assumed about 10,000 candidates; nothing enforced it | Evaluation ceiling N_max enforced at study creation (§7.1) | Resolved in structure; N_max value unresolved (D-OP-11) |
| X-7 | Backend test used population 8, below the allowed 12–200 | The test uses the smallest allowed population (§16 item 10) | Resolved |
| X-8 | "Default budget well below the timeout" versus "budget = timeout − margin", with no value | PD-7: T_study = min(1500 s, `job_timeout_s` − m) (§7.2) | Resolved; sufficiency unverified (D-OP-13) |
| X-9 | Unclear whether the budget applied per repeat or per study | Per study, shared by all repeats (§7.1) | Resolved |
| X-10 | C-P3 on by default with P1 bounds 300–450 °C wasted evaluations | Moot for v1 (PD-4); recorded for P1 (§23) | Deferred |

**Gaps.**

| ID | Gap in revision 3 | Revision 4 | Status | Blocks |
|---|---|---|---|---|
| G-1 | Safety margin had no value | 300 s available at the default timeout under PD-7; required components defined (§7.2) | **Unresolved:** sufficiency to be measured | Step 9 |
| G-2 | "Estimated front size" for the reserve undefined | Adaptive reserve recomputed per batch from the actual front (§7.3) | Resolved in structure; factor f unresolved (D-OP-13) | Step 9 |
| G-3 | s_Q had no value | Needed only for G2 graded refusals; moved to the G2 enabling conditions | Deferred (G2) | — |
| G-4 | Fixed CV for refused and failed candidates undefined | Set from the scan, above the largest violation found in the box (§5) | **Set from the scan:** 2100 (2026-12-04; margin factor 10 awaiting confirmation) | Step 3 |
| G-5 | At-bound tolerance 0.1 % not tracked as a decision | Part of D-OP-17, together with the new at-constraint flag | Proposed (no source) | Step 5 |
| G-6 | Scan conditions (feeds, pressure, agent and steam temperatures) unspecified | Scan runs at the conditions v1 offers; the study records its coverage (§3.4); D-OP-28 | **Resolved** (D-OP-28, 2026-12-04) | — |
| G-7 | Approval to install pymoo was not listed | Listed as step 1's precondition (§20) | **Resolved:** approved by the team on 2026-12-04 (pymoo 0.6.2) | — |

### 22.4 Verification for revision 4 (2026-11-30)

Each check read the source or ran the existing, unchanged M4 model. Nothing in the repository was modified. The scripts and their output are outside the repository.

| Claim checked | Method | Result | Effect on this MSD |
|---|---|---|---|
| Global timeout | `core/config.py`, `.env.example`, `docker-compose.yml`, `jobs/runner.py` | `job_timeout_s` = 1800 s by default, set by `JOB_TIMEOUT_S`; not set in compose; passed by `rq_enqueue` for every kind | §7.2 |
| When the RQ timeout starts | rq 3.0.1 `worker/base.py` (`perform_job`), `worker/worker_classes.py` | Timer starts when the work horse starts the job; the horse is killed when still working 60 s after the timeout | §7.2, §14.7 |
| How the worker learns job kinds | `workers/worker.py`, `jobs/runner.py`, `jobs/registry.py` | The worker imports kinds only through `app.jobs.registry`; registering a new kind needs an additive entry there | §14.2, D-OP-27 |
| Progress stream for long jobs | `api/v1/jobs.py`, `useJobEvents.ts` | The event stream ends after `max_s` (default 900 s, maximum 3600 s) with a `timeout` event; the existing panel then closes its stream | §14.4 |
| Estimated-HHV labels in Reports | `ReportsPage.tsx` | Values from an estimated HHV carry a "Corr" badge and a statement | §11.5, §16 item 11 |
| Mathematical definitions of CGE and gas LHV | `equilibrium.py` (`simulate_fuel`) | CGE = E_gas / F; LHV_gas = E_gas / V_dry; Q uses the HHV through the feed formation enthalpy | §4.4 |
| HHV dependence in G1 | Bagasse (estimated HHV); HHV shifted by ±0.77 MJ/kg dry basis; air at T 600, 800, 1000, 1200 °C × ER 0.1, 0.2, 0.3, 0.4, 0.6 | Composition and LHV_gas unchanged (difference 0); CGE ratio 0.95925 and 1.04436 at all 20 points; Q shifted by exactly ∓0.77 MJ/kg; Q changed sign at 2 of 20 points | §4.2, §4.4 |
| Behaviour of (CGE, LHV_gas) | Coconut test feed (HHV test input 20.5 MJ/kg) and bagasse library feed (estimated HHV). Air and oxygen: T 600–1200 °C (50 °C steps) × ER 0.05–0.95 (0.05 steps). Steam: T × S/B 0.1–5 (21 values), steam at 150 °C. 1,534 points | All points returned results. Spearman ρ(CGE, LHV): 0.96–0.98 (air, oxygen), 0.52–0.53 (steam). CGE maximum within one ER step of the carbon boundary on 13 of 13 temperature lines (both feeds, both agents); LHV strictly falling with ER on 13 of 13 lines (air) and 5 of 13 (oxygen). Unconstrained front: Q 3.65–8.08 MJ/kg, CGE 0.98–1.25. With Q ≤ 0: fronts of 4, 2, 3 and 1 points, Q between −0.66 and −0.01 MJ/kg; air high-LHV end at carbon conversion 0.57 and 0.52. Steam: no point with Q ≤ 0. (CGE, Q⁺) fronts: 19–29 points | §4.4, D-OP-26; these are model checks on a coarse grid, not the robustness scan and not optimization results |

### 22.5 Objective-pair study (2026-11-30 to 2026-12-01)

**How it was run.**
- The unchanged M4 model was called through `simulate` and `simulate_fuel`, without route calls or M5 audits: about 36,900 calls, every one of which returned a result.
- Feeds: the coconut test feed (HHV test input 20.5 MJ/kg) and the bagasse library feed (Channiwala & Parikh estimate).
- Fixed inputs: 101.325 kPa, agent at 25 °C, steam at 150 °C.
- Grids:
  - air and oxygen: T 600–1200 °C in 10 °C steps × ER 0.01–0.99 in 0.01 steps;
  - steam: 20 °C steps × S/B 0.05–5 in 0.05 steps;
  - air + steam: 50 °C steps × ER in 0.05 steps × seven S/B values.
- The scripts and data are outside the repository.

| Check | Method | Result | Effect on this MSD |
|---|---|---|---|
| Reproduction of §22.4 | The §22.4 script rerun unchanged; the coarse subset of the dense grids | Identical output apart from run time; the same fronts on the coarse subset | §22.4 confirmed |
| Identity LHV_gas = CGE·F/V_dry | F back-computed at every dense point | Constant within 10⁻⁸ relative (M4 rounding). Bagasse: F = 18.126277 MJ/kg = LHV_ar·(1 + m) | §4.4 |
| (CGE, gas LHV) with a heat limit | Dense grids; Q_max +2 to −1 MJ/kg as probes | Oxygen: 1–4 points, at most 1.3 % of the feasible ranges. Steam: no feasible point at Q_max ≤ 0.5. Air: 6–24 points at 600–760 °C, 83–95 % with solid carbon; the LHV width falls from 33 % to 2 % of its feasible range (coconut) | Not the default pair |
| (CGE, Q⁺) | Dense grids | 102–112 points (air, oxygen) at 680–1200 °C; X_C ≥ 0.99; about 1 % at a grid bound; Q⁺ 0–5.6 MJ/kg; gas LHV along the front 5.7–9.4 (air) and 10.6–11.8 (oxygen). Steam: 64–68 points | Approved pair (D-OP-26) |
| Other second objectives with CGE | Dense grids | Carbon conversion: 1–2 points. Dry-gas yield: 780–1,380 points running to ER 0.99 and CGE 0.01. Gas HHV: Spearman 0.998–0.9999 with LHV | Rejected |
| (Gas LHV, Q⁺) | Dense grids | Air: every front point at a grid bound, all with solid carbon (X_C 0.41–0.76) | Rejected |
| HHV dependence | Bagasse, coarse air and oxygen grids, HHV ±0.77 MJ/kg | Composition and LHV unchanged; CGE ×0.959251 and ×1.044364; Q ∓0.770 exactly. Pareto-set Jaccard similarity: (CGE, LHV) with a heat limit 0.0; (CGE, Q⁺) 0.81–0.89 | §4.4 |
| Grid refinement | Coconut, air, Q ≤ 0 | Coarse grid: 4 points (CGE 0.52–0.82). Dense grid: 10 points (CGE 0.52–0.85). A real short front, not a grid artefact | §4.4 |

These are model checks on grids. They are not optimization results and not the robustness scan of §3.4. No experimental data are involved, apart from the literature feed analyses and the M7 error statistic.

### 22.6 Verification for revision 6 (2026-12-01)

Each check read the source. Nothing was modified.

| Claim checked | Method | Result | Effect on this MSD |
|---|---|---|---|
| The worker sees only kinds registered through `app.jobs.registry` | `workers/worker.py`, `jobs/runner.py`, `jobs/registry.py` | The worker runs `app.jobs.runner.execute_job`; `runner` imports `REGISTRY` from `registry`; `execute_job` looks the kind up there inside its error handling | §14.2 |
| The registry anticipates new kinds | `jobs/registry.py` docstring and `register` | "Modules register their own kinds (… optimization …) as they are built"; `register` refuses duplicate names | §14.2 |
| Existing tests that depend on the set of kinds | `backend/tests/test_jobs.py` | Line 14 asserts the kinds are exactly `["biomass_batch"]`; lines 80–83 patch `REGISTRY["biomass_batch"]` only | D-OP-30 |
| How the interface shows job kinds | `frontend/src/features/jobs/JobsPanel.tsx`, `frontend/src/api/client.ts` | The panel labels `biomass_batch` and falls back to the raw kind name; `jobKinds` is defined in the API client but used by no page | §14.2 |

### 22.7 Review of the approved pair, CGE and Q⁺ (2026-12-01)

**Method.** The saved M4 points of §22.5 (dense grids, both feeds) were reanalysed. No new model calls were made, and nothing in the repository was modified. The team reconfirmed D-OP-26 after this review.

| Check | Method | Result | Effect on this MSD |
|---|---|---|---|
| Equations and units | `equilibrium.py`: `heats_of_combustion`, `simulate_fuel`, `_products_enthalpy_kj`, `_feed_enthalpy_kj` | CGE = E_gas/F, dimensionless (`cold_gas_efficiency_lhv`). Q = (H_products − H_in)/1000, MJ per kg dry fuel (`heat_duty_mj_per_kg`; + supply, − removal). Q⁺ = max(Q, 0) is applied by the optimizer, not by M4 | §4.1, §4.4 |
| Heat limit C-G2 together with Q⁺ | Pareto sets with Q ≤ Q_max for Q_max +2, +1, +0.5, 0, −0.5, −1 MJ/kg, compared with the unconstrained (CGE, Q⁺) front | Q_max ≥ 0: identical to the unconstrained front cut at Q⁺ ≤ Q_max, in every case with a feasible point. Q_max = 0: one point. Q_max < 0: one point, with Q⁺ constant at 0. Steam: no feasible point at Q_max ≤ 1 (coconut) and ≤ 0.5 (bagasse) | §5 rule (proposed) |
| Where Q⁺ = 0 | Share of grid points with Q ≤ 0; the front's Q⁺ = 0 end | Air 63–67 %, oxygen 72–75 %, air + steam 48–51 % (coarse grid), steam 0 %. The front keeps one of these points: the highest CGE, at Q −0.01 to −0.05 MJ/kg, 690–750 °C, ER 0.25–0.32, X_C ≥ 0.998 (air, oxygen) | §4.4 (Rule 3) |
| Front by agent | (CGE, Q⁺) fronts on the dense grids | Air: 102–108 points; CGE 0.85–1.10; Q⁺ 0–5.6 MJ/kg; ~1 % at a grid bound. Oxygen: 105–112 points; CGE 0.90–1.10; Q⁺ 0–4.8; ~1 %. Steam: 64–68 points; Q⁺ never 0 (0.95–8.1); low-heat end at T 600 °C and S/B 0.05 (grid bounds), X_C 0.45–0.51; ~31 % at a grid bound. Air + steam: 33–34 points on the coarse grid, 71–73 % at a grid bound; inconclusive until the scan | §4.4 |
| Marginal gain along the front | Highest CGE for Q⁺ ≤ 0, 0.5, 1, 2, 3, 4, 5 MJ/kg; gain in E_gas per MJ of Q⁺ | Air and oxygen: 0.88–1.38 MJ per MJ below Q⁺ ≈ 3 MJ/kg (front at 780–890 °C there); 0.29–0.99 between 3 and 4; 0.02–0.52 above 4. ER falls from 0.28–0.32 to 0.12–0.13 along the front (air). Gas LHV along the front: air 5.7–9.4, oxygen 10.6–11.8 MJ/Nm³ | §4.4 |

These are model checks on grids. They are not optimization results and not experimental validation.

### 22.8 Verification for revision 7: D-OP-30 (2026-12-01)

**Method.**
- The jobs tests were run with a stand-in `optimization_study` kind, registered in memory by a pytest plugin kept in the scratchpad. The stand-in has a params model with a study ID and a no-op handler; it imitates the one approved registry entry and is not M8 code.
- The adjusted test is a scratchpad copy of `test_jobs.py` with only line 14 changed, run with a copy of `conftest.py`.
- No project file was modified. Tests ran with `-p no:cacheprovider`.

| Run | Test file | Registered kinds | Result |
|---|---|---|---|
| A | `backend/tests/test_jobs.py`, unchanged | `biomass_batch` | 8 passed |
| B | unchanged | `biomass_batch`, stand-in | 1 failed (`test_kinds_are_listed_with_param_schemas`, line 14), 7 passed |
| C | copy with line 14 adjusted | `biomass_batch`, stand-in | 8 passed |
| D | copy with line 14 adjusted | `biomass_batch` only | 1 failed (line 14): a missing kind is detected |
| E | copy with line 14 adjusted | `biomass_batch`, stand-in, one unexpected kind | 1 failed (line 14): an unexpected kind is detected |
| F | full backend suite, unchanged | `biomass_batch`, stand-in | 1 failed (line 14), 135 passed: no other test depends on the set of kinds |

### 22.9 Step 1: pymoo compatibility and installation (2026-12-04)

Approved by the team the same day (G-7). Installed into the project environment `.venv` only; the backend image is unchanged until §20 step 9.

| Check | Method | Result |
|---|---|---|
| Release and wheels | PyPI metadata for pymoo 0.6.2 | Latest release, uploaded 2026-06-28; wheels for CPython 3.12 on Windows (amd64) and Linux (manylinux x86_64 and aarch64, musllinux) |
| Declared requirements | PyPI `requires_dist` | numpy ≥ 1.19.3 (no upper limit), scipy ≥ 1.1, moocore ≥ 0.1.7, autograd ≥ 1.4, cma ≥ 3.4.0, matplotlib ≥ 3, alive_progress, Deprecated |
| Effect on installed packages | `pip install --dry-run pymoo==0.6.2` | 19 new packages (pymoo, moocore, autograd, cma, matplotlib and their dependencies); **numpy 2.5.5 and scipy 1.18.1 unchanged** |
| Import and compiled extensions | Python 3.12.10, numpy 2.5.5 | Imports without warnings; compiled extensions load (`is_compiled()` true) |
| Smoke run (not §16 item 5) | NSGA-II, population 100, 200 generations, seed 1, on ZDT1 and ZDT2 | Ran without warnings; 100-point fronts. This only shows that the library runs here; the item-5 test uses the settings approved at step 4 and the Q7(b) rule |

`packages/pyroverse_opt/pyproject.toml` pins `pymoo==0.6.2` in the `optim` extra. The evaluator and the problem definition (§11.1, §5, §8) do not import pymoo; only the search (step 4) and the §16 item 4 test do, and that test is skipped where pymoo is absent.

## 23. Future roadmap (out of v1)

- **P1, the pyrolysis programme (PD-4).** The design is kept in §3.3, §4.5 and §22.2. Reviving it needs:
  - cited heating-rate and hold-time bounds (Q3);
  - the C-P1 and C-P2 thresholds (Q7a);
  - D-OP-6: for final temperatures above 400 °C, choose between a 300–400 °C bound and constraint C-P3, avoiding evaluations that are infeasible by default (X-10);
  - D-OP-8: exclude energy objectives while the product heating values remain user constants;
  - re-measured costs (≈ 0.6 s per evaluation: about 2,500 evaluations fit in 25 minutes before verification);
  - a P1 robustness check.

  P1 constraints, kept for that revision:

  | ID | Constraint | Form | Scale | Default then |
  |---|---|---|---|---|
  | C-P1 | Minimum conversion | X_min − (1 − Y_wood) ≤ 0 | 0.01 | On; threshold to be set (Q7a) |
  | C-P2 | Kinetics inside the fitted range | s_out − s_max ≤ 0, where s_out is M2's share of conversion outside 325–385 °C (M2 warns above 0.05) | 0.01 | On; threshold to be set (Q7a) |
  | C-P3 | Final temperature beyond the investigated range | T_f − 400 ≤ 0, if applied as a constraint | 1 °C | D-OP-6 |
- **Route D, the split feed (D-OP-3).** Deferred: its energy objectives depend on user-supplied pyrolysis product data, and it contains the P1 kinetics.
- **Route C.** Needs measured char data.
- **G2.** If it is not enabled within M8, its design (§3.2, §8.2) moves here.
- **Pressure as a variable** (D-OP-4); **three objectives** (PD-8); **H₂ yield** (O-G2, for a hydrogen purpose); **uncertainty propagation** of the feed analysis.
- **ML surrogates.** Each needs its own MSD, a domain check per candidate, and physics re-verification (§10).
- **Scenario comparison for gasification runs** (Q10).

## 24. Approval checklist (revision 8)

**Already settled by the project decisions** (no further approval needed):
- PD-1 to PD-8 as recorded in §0;
- the decisions marked **Settled** in §18;
- route D deferred.

**Needs team approval before the step shown:**
- [x] **D-OP-26: the v1 objective pair**: maximize CGE (O-G1) and minimize Q⁺ (O-G4). Approved by the team on 2026-12-01.
- [x] Whether any other pair is offered in v1: none. Approved by the team on 2026-12-04.
- [x] **C-G2 with Q_max < 0 while Q⁺ is an objective:** refused at study creation (§5). Approved by the team on 2026-12-04.
- [x] **Q11:** external heat is a design option. Answered by the team on 2026-12-01.
- [x] **D-OP-27:** exactly one new entry in `jobs/registry.py` registers `optimization_study`, under the seven restrictions of §0. Decided by the team on 2026-12-01.
- [ ] **D-OP-27 detail:** confirm that the import statement the entry needs counts as part of the one entry (step 7).
- [x] **D-OP-30 (approved by the team on 2026-12-01):** change the expected kind list in `backend/tests/test_jobs.py:14` to `["biomass_batch", "optimization_study"]`, with no other test change; place the registry entry after `biomass_batch` (§14.2, §22.8). Applied at step 7.
- [x] **D-OP-28:** air and oxygen; 101.325 kPa; agent at 25 °C; the five cited library feeds. Decided by the team on 2026-12-04.
- [x] **D-OP-7(a):** T 5 °C × ER 0.01. Decided by the team on 2026-12-04.
- [x] **D-OP-4 and D-OP-5:** 101.325 kPa; outer box ER 0.01–0.99. Decided by the team on 2026-12-04.
- [x] **G-7:** check compatibility and install pymoo 0.6.2. Approved by the team on 2026-12-04.
- [x] **D-OP-9 and D-OP-14:** constraint scales and abort thresholds, accepted as provisional values without a source. Approved by the team on 2026-12-04.
- [ ] **D-OP-2, D-OP-10, D-OP-11, D-OP-12, D-OP-16 and D-OP-7(b):** search method, operator principle, population, generations and N_max, repeats, re-evaluation scope, grid-check rule (step 4).
- [x] **Q7(b):** the reference-resolution rule (§16). Decided by the team on 2026-12-04.
- [ ] **D-OP-15 and D-OP-17:** hypervolume margin and flag tolerances (step 5).
- [ ] **D-OP-18:** saving candidates as runs (step 6).
- [ ] **D-OP-21:** lost-worker multiplier and floor (step 7).
- [x] **Q7(b) follow-up (audit 2026-12-08, §21.3), decided by the team on 2026-12-08: adopt IGD⁺ with the same r (definition in §16).** the oxygen cross-check fails IGD ≤ r because the search dominates the grid on the carbon-boundary ridge. Options were: keep the rule (oxygen not accepted), adopt IGD⁺, or refine the reference grid on the ridge.
- [ ] **Accept the consequences of PD-6 and PD-7:**
  - a study occupies the single worker for up to 25 minutes;
  - the existing jobs panel may stop live updates after 15 minutes;
  - a cancelled study's job shows `succeeded`;
  - the new kind appears in the generic jobs API and in the jobs panel, under its raw name `optimization_study`.

**Evidence to collect (unresolved, with the step that needs it):**
- [ ] D-OP-29: Q_max, LHV_min and X_C,min, from the plant heat design, the engine fuel specification and the conversion requirement. Until then these are user inputs with no default.
- [x] G-4: the fixed CV, from the scan (step 3): 2100, set on 2026-12-04 (§3.4).
- [ ] Confirm the margin factor ten in the fixed CV (§5), a value without a source.
- [ ] D-OP-13 / G-1: margin sufficiency and the variance factor, from measurement on the deployment worker (step 9). The deployment host (Q5) is needed for that.
- [ ] Q2: a cited ER and S/B range, if one exists (optional).

**Explicitly not approved by anything in this document:** any engineering parameter, constraint threshold, algorithm setting or tolerance listed above.
