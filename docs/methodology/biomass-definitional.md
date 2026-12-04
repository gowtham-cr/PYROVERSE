# MSD: Biomass characterization — definitional calculations

Status: **Implemented 2026-11-28, awaiting team review** (implemented ahead of review because it contains no empirical parameters; see §7)
Milestone: M1 (partial)
Code location: `packages/pyroverse_sim/src/pyroverse_sim/biomass/characterization.py`
Model ID / version: `biomass.characterization.definitional` 1.0.0

## 1. Purpose
Express a user-entered proximate and ultimate analysis on as-received (ar), dry (db) and dry ash-free (daf) bases; derive fixed carbon and oxygen by difference when not reported; check closure; compute molar atomic ratios and the empirical formula. Serves SRS Module 2 (biomass characterization).

## 2. References
- ASTM D3180, *Standard Practice for Calculating Coal and Coke Analyses from As-Determined to Different Bases* — basis-conversion relations.
- IUPAC Commission on Isotopic Abundances and Atomic Weights — conventional standard atomic weights.

## 3. Governing equations
With M = as-received moisture (wt%), A_db = dry-basis ash (wt%), all compositions in wt%:

| Conversion | Relation |
|---|---|
| ar → db | x_db = x_ar · 100 / (100 − M) |
| db → ar | x_ar = x_db · (100 − M) / 100 |
| db → daf | x_daf = x_db · 100 / (100 − A_db) |
| daf → db | x_db = x_daf · (100 − A_db) / 100 |
| Fixed carbon by difference | FC = 100 − (M) − VM − A on the reported basis (M only on ar) |
| Oxygen by difference (db) | O_db = 100 − C − H − N − S − A_db |
| Oxygen by difference (daf) | O_daf = 100 − C − H − N − S |
| Molar ratio | (X/C) = (w_X / M_X) / (w_C / M_C) |

## 4. Parameters
| Symbol | Value | Unit | Source |
|---|---|---|---|
| M_C | 12.011 | g/mol | IUPAC conventional |
| M_H | 1.008 | g/mol | IUPAC conventional |
| M_N | 14.007 | g/mol | IUPAC conventional |
| M_O | 15.999 | g/mol | IUPAC conventional |
| M_S | 32.06 | g/mol | IUPAC conventional |
| Closure tolerance | user setting, default 0.5 | wt% | Data-quality setting, not a scientific constant |

## 5. Inputs and outputs
Inputs: proximate basis (ar/db), moisture (ar), VM, FC (optional), ash; ultimate basis (db/daf), C, H, N, S, O (N, S, O optional).
Batch import (added 2026-12-04): a CSV file with one measured analysis per row, whose columns are the API field names of `BiomassSampleIn` (header-only template in the interface). Empty cells stay "not reported"; nothing is filled in. Every row is first checked by `POST /api/v1/biomass/characterize` (nothing saved); only rows the backend accepts are saved, through the existing `biomass_batch` job. A heating value counts as measured only when `hhv_measured_mj_kg` is given; `hhv_estimate_method` opts in to the labelled correlation estimate. Excel workbooks are saved as CSV first (no spreadsheet library is added). Code: `frontend/src/features/biomass/csvImport.ts`, `BiomassImport.tsx`.
Outputs: proximate on ar (if M given), db, daf; ultimate on db and daf; H/C, O/C, N/C, S/C (mol/mol); empirical formula per C atom; closure checks; warnings; assumptions. Entered values keep provenance `user_input`; derived values are `engineering_calculation`.

## 6. Assumptions
1. Compositions are mass percentages.
2. Dry and dry ash-free ultimate analyses exclude moisture hydrogen and oxygen.
3. Ultimate analysis is not produced on an as-received basis (it needs a convention for moisture H and O that the user has not chosen).
4. When N or S is not reported, oxygen by difference includes it; a warning is shown.
5. Oxygen by difference also contains every element without an input field (for example chlorine); this is stated in the result's assumptions.

## 7. Validity range and limitations
Definitions only: no empirical correlations, no fitted parameters, so there is no experimental validation to perform. Correctness is established by verification tests. Heating values (HHV/LHV) are a separate model: [biomass-heating-value.md](biomass-heating-value.md). The cited feedstock catalogue is described in [biomass-feedstock-library.md](biomass-feedstock-library.md).

## 8. Numerical method
Closed-form arithmetic; no solver.

## 9. Verification plan (implemented)
`packages/pyroverse_sim/tests/verification/test_biomass_characterization.py`: hand-calculated conversions, by-difference flags and provenance, daf→db conversion, named-field error cases, and property-based tests that every basis closes to 100 wt% for arbitrary valid inputs.

## 10–11. Literature reproduction / experimental validation
Not applicable (definitional).
