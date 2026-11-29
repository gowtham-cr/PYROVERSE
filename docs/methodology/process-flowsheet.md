# MSD: Integrated process configuration — flowsheet (M3)

| | |
|---|---|
| Status | **Implemented and verified, 2026-11-29 (v1.0.0).** Decisions D-FS-1 … D-FS-7 (§8) approved by the project team on 2026-11-29. §10 lists where the implementation differs from the draft. |
| Milestone | M3 (flowsheet engine, process flow diagram, stream table, Sankey) |
| Code | `packages/pyroverse_sim/src/pyroverse_sim/flowsheet/engine.py` (physics); `backend/app/api/v1/flowsheets.py`, `backend/app/services/flowsheet.py` (API); `frontend/src/features/process/` (interface) |
| Architecture | [architecture.md](../architecture.md) §3.4; approved requirement A-8 (integrated pyrolysis–gasification flowsheet with configurable routing; each downstream unit receives the correct upstream streams) |

## 1. Purpose

Connect the verified unit models into one calculated process, passing real streams from unit to unit. Report closed mass, element and energy balances per unit and for the whole flowsheet, plus a stream table and Sankey diagrams.

The flowsheet adds **no new physics**. Every unit runs its verified model unchanged: M1 characterization and heating value, M2 pyrolyzer and M4 equilibrium gasifier. The flowsheet only routes streams between them and checks the balances. The only arithmetic it adds is the ideal separator, the splitter, char cooling and the mixing of solids for route C. All of these are exact balance statements, not correlations.

## 2. What the existing models can supply

| Unit | Model | Needs from its inlet | Provides on its outlets |
|---|---|---|---|
| Feed | M1 characterization + heating value | — | Biomass: proximate and ultimate analysis, moisture, ash, HHV/LHV (measured or labelled estimate) |
| Pyrolyzer | M2 v1 (Thurner, Mann & Beck kinetics) | Biomass composition, moisture, ash, HHV | **Masses** of gas, tar, char, unconverted feed, ash, water vapour; heat duty when product data are supplied |
| Gasifier | M4 v1 (0-D equilibrium) | **Elemental composition** (C, H, O, N, S), moisture, ash and HHV of its solid feed | Syngas composition and flow, graphite, ash, heat duty, efficiencies |

**The coupling gap and how v1 closes it (D-FS-1).** In route C, char from the pyrolyzer feeds the gasifier. The gasifier needs the char's elemental composition and HHV. M2 v1 does not calculate product compositions: by approved decision D-PY-1 they are user-supplied, because no product-composition correlation has been verified. Route C therefore runs only when the user enters a **measured** char ultimate analysis (wt% daf) and HHV (MJ/kg daf). Without them the request is refused with a field error. Nothing is estimated.

## 3. Streams

- **Types:** solid, gas, vapour. Connections are fixed by the template routes (D-FS-4), so there is no user-made connection to type-check in v1.
- **Contents:** T, mass flow, components (kg/h), elements (kg/h) where known, energy (kW) where known, and provenance. Gas species are the M4 set (H₂, CO, CO₂, CH₄, H₂O, N₂, O₂) plus the user-entered pyrolysis gas species. Pseudo-components are biomass, char, tar, ash, water vapour and unconverted feed.
- **Pressure:** not carried per stream in v1. Every unit is set at its own entered pressure, and no unit's balance depends on the pressure of its inlet.
- **Unknown properties:** a property that is not known is carried as unknown and never estimated. Pyrolysis product compositions (D-PY-1) are unknown, so the element balance of the pyrolyzer and separator is reported as "not checkable". A stream energy that needs missing product data is reported as unknown, with the reason.
- **Energy basis (kW):** energy relative to the complete-combustion products at 25 °C (CO₂ gas, liquid water, SO₂, N₂, O₂). This equals the gross chemical energy (HHV) plus sensible and latent heat. Elements are conserved in every unit, so a unit's heat duty equals E_out − E_in on this basis (Hess's law). The basis is the one M2 already uses (heating-value differences), and M4's formation-enthalpy duty maps onto it exactly (§9). It replaces the draft's "elements at 25 °C" reference (§10).
  - Gas species: NASA polynomial enthalpies (the M4 data), referred to their combustion products.
  - Biomass, char and tar: HHV.
  - Water vapour: latent heat at 25 °C plus sensible heat.
  - Sulfur: burns to SO₂ in the HHV definition but forms no SO₂ in the M4 species set. The gasifier energy check therefore includes n_S·ΔfH°(SO₂) = n_S·(−296.81 kJ/mol) (CODATA via NIST WebBook).

## 4. Unit set (D-FS-2)

| Tag | Unit | Model | Routes |
|---|---|---|---|
| F-101 | Feed | M1 characterization and heating value; feed rate as received or dry | all |
| M-102 | Feed splitter | User-set fraction to the gasifier; every component split in the same ratio | D |
| R-201 | Pyrolyzer | M2 v1, unchanged | B, C, D |
| S-202 | Char/vapour separator | Ideal split (D-FS-5): char, ash and unconverted feed to the solid outlet; gas, tar and water vapour to the vapour outlet; no heat duty | B, C, D |
| C-205 | Char transfer and cooling | Cools the solids to 25 °C, because M4 takes its feed at 25 °C. The heat removed is reported and needs the entered solid heat capacity | C |
| R-301 | Gasifier | M4 v1, unchanged | A, C, D |

No mixer was built, because no v1 route joins two streams. The condenser, combustor, vapour reformer, heat exchangers and heat recovery are shown on the diagram and marked "not modelled". Each needs its own verified model. Recycles and tear streams are deferred (D-FS-3).

## 5. Solution

- **v1:** sequential-modular, in the fixed order of each acyclic template route (D-FS-3).
- **Later:** loops through tear streams with Wegstein acceleration (architecture §3.4).
- **Model validity:** each unit's validity limits are enforced unchanged. Examples are the pyrolysis final temperature (300–450 °C) and the gasifier temperature (600–1200 °C). A violation refuses the whole flowsheet with a field error that points at the input, for example `programme.tf_c` or `gasifier.temperature_c`. No partial result is shown.
- **Closure checks (D-FS-7):** tolerances are fixed.
  - Mass and element residuals: at most 10⁻⁸ relative to the unit's inlet mass.
  - Energy residuals: at most 10⁻⁶ relative to the feed's chemical energy flow.
  - Each unit is checked, and the flowsheet as a whole is checked: boundary in + total heat = boundary out.
  - A failed check marks the result "Fail" and adds a warning. Results stay visible for inspection (§10).
- **Recalculation:** every solve recalculates the whole route, in under 1 s in verification. Recalculating only the affected units (hash of unit inputs) is deferred (§10).

**Gasifier energy check.** The flowsheet computes the gasifier's inlet and outlet stream energies independently on the §3 basis. It compares E_out − E_in with the heat duty that M4 computes from formation enthalpies (HV-11 for the feed, NASA data for the gases), plus the sulfur term. Agreement shows that the two enthalpy references are consistent. The pyrolyzer's duty is defined by heating-value differences, so on this basis its energy check is an identity. The flowsheet reports the M2 duty as given.

**Analysis closure.** The entered proximate and ultimate analyses close to 100 wt% only within the M1 tolerance of ±0.5 wt%. The gasifier model receives the element moles from that analysis. Any mass that carries no element in the gasifier model is reported as "analysis closure" (kg/h) with a warning. It is not normalised away.

## 6. Routes for v1 (D-FS-4)

| Route | Units | Requirements |
|---|---|---|
| A. Direct gasification | F-101 → R-301 → product gas, solid residue | Gasifier conditions |
| B. Pyrolysis only | F-101 → R-201 → S-202 → char collection; vapour and gas collection | Temperature programme. The energy balance needs the M2 product data; without them it is reported as incomplete, with the missing items listed |
| C. Pyrolysis, then char gasification | F-101 → R-201 → S-202 → C-205 → R-301 | Temperature programme, gasifier conditions, **measured char ultimate analysis and HHV** (D-FS-1). If unconverted feed reaches the gasifier, the feed's own ultimate analysis and HHV are used for that part |
| D. Split feed | F-101 → M-102 → R-301 (route A) and R-201 → S-202 (route B) | Split fraction 0 < f < 1, and the requirements of A and B |

## 7. Interface (no redesign)

The Process configuration page keeps its process flow diagram. The units of the selected route are highlighted. Units without a model are dashed and labelled "not modelled". The page gains:
- a route selector (A–D);
- feed, pyrolyzer, char and gasifier parameter panels that reuse the M2 and M4 inputs;
- **Solve flowsheet** and **Save run** buttons;
- readouts: mass in, mass and energy residuals, net heat to units, closure status;
- mass and energy Sankey diagrams. The energy diagram is drawn only when every stream energy is known (D-FS-6); otherwise the panel lists what is missing;
- a stream table (stream, source → target, type, T, mass, energy, main components), with provenance carried in the API;
- unit balances (heat, mass, element and energy residuals; "n/a" with the reason when a residual is not checkable), plus warnings and assumptions.

Saved runs (kind "flowsheet") appear in the run history and have a report page with the configuration, stream table and unit balances.

## 8. Decisions (approved 2026-11-29)

| ID | Decision | Approved |
|---|---|---|
| D-FS-1 | Source of char (and tar/gas) composition and HHV for downstream units | User-supplied measured char ultimate analysis and HHV, so route C runs only with measured char data. A published product-composition model (e.g. Neves et al. 2011) is later work, after verification from the paper |
| D-FS-2 | v1 unit set | §4; condenser, combustor, reformer and heat exchangers deferred until each has a verified model |
| D-FS-3 | Recycles in v1 | Acyclic only |
| D-FS-4 | Routing in the interface | Template routes A–D with parameters; free-form editor later |
| D-FS-5 | Separator model | Ideal split by stream type, stated as an assumption |
| D-FS-6 | Sankey basis | Mass and energy. Energy only where every stream's energy is known; otherwise the missing streams are listed |
| D-FS-7 | Closure tolerances | Mass and element relative 10⁻⁸; energy relative 10⁻⁶ of the feed's chemical energy flow |

## 9. Verification

All checks below are **code verification**: the flowsheet reproduces its verified unit models and closes its balances. None is experimental validation (D-7).

### 9.1 Automated tests

**Physics:** `packages/pyroverse_sim/tests/verification/test_flowsheet.py`, 18 tests.

| Test | Shows |
|---|---|
| Route A equals a direct M4 run | Syngas flow (rel. 10⁻⁹), dry H₂ (rel. 10⁻¹²). The heat duty equals M4's duty plus the sulfur term n_S·296.81 kJ/mol (rel. 10⁻⁹), confirming the §3 basis |
| Route B equals a direct M2 run | Tar, char and heat duty (rel. 10⁻¹²) |
| Route D scales routes A and B | Each branch equals f × A and (1 − f) × B (rel. 10⁻⁹); the splitter residual is exactly 0 |
| Route C gasifies the measured char | Closed balances; char cooled to 25 °C with heat removed; warning that the char data are user-entered |
| Route C with unconverted feed | A short programme (25 → 320 °C, 50 K/min, no hold) leaves unconverted feed. It enters the gasifier with the feed's own analysis; the gasifier element residual is within 10⁻⁸ |
| Flowsheet energy | E_in + ΣQ = E_out (rel. 10⁻⁹) |
| Missing product data | Energy totals and the energy Sankey are absent, the missing items are listed, and the mass balance still closes. Nothing is estimated |
| Mass Sankey | Every unit node balances, including analysis closure |
| Analysis closure | A feed analysis closing to 100.05 wt% gives a reported, non-zero closure term with a warning; the mass residual stays within 10⁻⁸ |
| Invalid configurations (8 cases) and as-received rate without moisture | Each refusal names its field |
| Dry-basis feed rate (added 2026-11-29, §12) | Routes A and D close; the feed stream and the gasifier both exclude the moisture |

**Backend:** `backend/tests/test_flowsheet.py`, 13 tests.
- Every route solves with closed balances.
- Stream and unit structure for route A.
- Route B without product data reports the missing energy items.
- Route C without char data is refused.
- Unit errors point to the nested field, e.g. `gasifier.temperature_c`.
- A saved run is stored and counted; an invalid run saves nothing.

**Frontend:** `frontend/src/features/process/ProcessPage.test.tsx`, 4 tests.
- The request contains only the route's units.
- Route C needs char data.
- Results show closure checks, the stream table and both Sankey diagrams.
- Unmodelled units are marked.
- An incomplete energy balance is reported, not estimated.

**Totals after M3:** physics 197, backend 110, frontend 74 tests. All pass. `ruff check` and the TypeScript check are clean, and the M3 files pass `ruff format --check`.

### 9.2 Browser workflow on the running stack (2026-11-29, code `6f5db92-dirty`)

**Feed:** sugarcane bagasse, Nunes et al. (2021) library record, with the Channiwala & Parikh HHV estimate (labelled as an estimate), at 100 kg/h as received.

**Conditions:**
- Gasifier: air, ER 0.3, 800 °C, 101.325 kPa.
- Pyrolysis: 25 → 375 °C at 10 K/min, 30 min hold.

**Pyrolysis product data and char analysis are test values, not measurements.** They are: gas CO/CO₂/CH₄/H₂ 40/50/6/4 mol%, char HHV 29 MJ/kg, tar HHV 17 MJ/kg, solid c_p 1.2 kJ/(kg K), tar enthalpy rise 0.9 MJ/kg; char C/H/N 80/3/0.3 wt% daf. The saved run is named "TEST" accordingly.

| Check | Result |
|---|---|
| Route A: page values equal `POST /api/v1/flowsheets/solve` | Syngas 265.436 kg/h; mass residual 8.7·10⁻¹⁴; energy residual 2.2·10⁻¹¹; both Sankey diagrams drawn |
| Route B without product data | "Energy balance incomplete" with the missing items listed; nothing estimated |
| Route C with char data | Char to the gasifier 30.055 kg/h; mass residual 1.1·10⁻¹⁴; flowsheet energy residual 1.2·10⁻¹¹; **gasifier energy check (stream energies vs M4 duty) 2.6·10⁻¹¹** |
| Route C, final temperature 500 °C | Refused at the field with the M2 limit (450 °C, D-PY-2) |
| Route D, split 0.4 | Units M-102, R-301, R-201, S-202; mass residual 5.5·10⁻¹⁴; energy residual 9.6·10⁻¹²; gasifier +3.56 kW, pyrolyzer −12.02 kW (from the test product data), net −8.46 kW |
| Route D with steam (S/B 0.5), via the API | Energy residual 1.5·10⁻¹² |
| Sankey node balance, routes A, C, D and D-steam, mass and energy | Worst node imbalance 2.2·10⁻¹¹ relative |
| Solve time | 0.11 s (A) to 0.67 s (C) |
| Save and report | Run saved; the report shows configuration, stream table and unit balances |
| Browser console | No errors |
| Regression (gasifier refactored for M3) | M1 21/21, heating value 14/14, M2 13/13, M4 11/11 browser checks pass |

The gasifier being heated at 800 °C is consistent with M4: for air at ER 0.3 the adiabatic equilibrium temperature is 736.6 °C. The negative pyrolyzer duty follows from the test product HHVs and is not a property of bagasse.

Screenshots are in `reports/2026-11-29_m3_flowsheet_verification/` (kept out of version control).

## 10. Differences from the draft

| Draft | Implemented | Reason |
|---|---|---|
| Enthalpy reference: elements at 25 °C | Complete-combustion products at 25 °C (HHV + sensible/latent heat) | M2's energy balance is defined by heating-value differences, and the tar and pyrolysis-gas formation enthalpies are unknown (D-PY-1). For units that conserve elements, the two references give identical duties. The gasifier check in §9 confirms this numerically |
| Typed ports; invalid connections rejected | Not needed in v1 | Template routes fix every connection (D-FS-4). Port typing returns with the free-form editor |
| Mixer in the unit set | Not built | No v1 route joins streams |
| A failed unit stops the calculation downstream; no downstream result shown | A unit that refuses its inputs (validity limits, missing data) stops the whole calculation with a field error. A closure check outside tolerance marks the result "Fail", adds a warning and keeps the results visible for inspection | So the failing quantity can be inspected. No check has failed in verification. **Needs team confirmation** |
| Recalculate only the affected units | Whole route recalculated on every solve | A route solves in under 1 s (§9.2); deferred |
| Stream table with P and HHV per stream | T, mass, components, elements, energy and provenance; P not carried | No v1 unit's balance depends on inlet pressure. HHV is included in the stream energy |
| — | Char transfer unit C-205 (route C) cools char to 25 °C | M4 takes its feed at 25 °C. Hot-char feeding needs an M4 change and is deferred |

## 11. Limitations

- **Route C depends on measured char data.** With test values, its outputs are examples only. No pyrolysis product-composition model is used (D-PY-1, D-FS-1).
- **Pyrolysis element balances are not checkable.** Product compositions are not modelled, so the pyrolyzer and separator report mass balances only.
- **Not modelled:** condenser, combustor, vapour reformer and heat recovery. Vapour and gas leave the boundary as one collected stream. Their energy is known only when the product data are entered.
- Char enters the gasifier at 25 °C; its sensible heat from the pyrolyzer is not recovered.
- **No recycles** (D-FS-3). Free-form routing is not available (D-FS-4).
- Every limitation of the unit models carries over unchanged: M2 (Thurner, Mann & Beck kinetics, 300–450 °C) and M4 (0-D equilibrium, 600–1200 °C, no tar, no kinetics).
- **No experimental validation.** The verification in §9 shows that the flowsheet reproduces its unit models and closes its balances. It does not show agreement with a real plant (D-7).

## 12. Correction found by the M5 cross-check (2026-11-29)

**Defect.** In routes A and D with a **dry-basis** feed rate and a feed whose moisture is known, the unit closure failed (R-301 mass residual 3·10⁻², flagged "Fail"). The two units used different conventions:
- The feed stream followed the M2 convention (moisture not included).
- The gasifier received M4's feed, which carries the moisture.

As-received rates, used in all earlier verification, were not affected.

**Correction.** With a dry-basis rate the gasifier now receives the same dry feed as the feed stream. A warning states that the moisture is excluded, and the cold gas efficiency uses the dry-basis fuel LHV. A physics test covers routes A and D on a dry basis (§9.1).

**Audits of M4 runs.** An M4 run given on a dry basis keeps M4's own convention (dry fuel with its moisture). The M5 audit therefore passes it to the flowsheet as the equivalent as-received rate.
