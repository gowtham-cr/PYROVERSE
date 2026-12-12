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
Batch import (added 2026-12-04; direct Excel `.xlsx` support added 2026-12-05): a CSV or Excel (`.xlsx`) file with one measured analysis per row, whose columns are the API field names of `BiomassSampleIn` (header-only CSV and `.xlsx` templates in the interface). Empty cells stay "not reported"; nothing is filled in. Every row is checked by the backend (`POST /api/v1/biomass/characterize` for CSV or `POST /api/v1/biomass/import/parse` for CSV/`.xlsx`, nothing saved); only rows the backend accepts are saved, through the existing `biomass_batch` job. A heating value counts as measured only when `hhv_measured_mj_kg` is given; `hhv_estimate_method` opts in to the labelled correlation estimate. Legacy binary `.xls` workbooks are refused with a message to save as `.xlsx` or CSV. Code: `backend/app/services/biomass_import.py`, `frontend/src/features/biomass/csvImport.ts`, `BiomassImport.tsx`.
Reading uploaded tables (added 2026-12-09; code `backend/app/services/import_tables.py`, tests `backend/tests/test_import_tables.py`). Every row of the file is accounted for, and the counts are returned with the preview, the parse result and the workflow (`accounting`: rows read, blank rows skipped, title and header rows, data rows, then accepted, rejected, invalid and duplicate; `reconciled` is false, with a critical finding, when a data row has no result).
- Excel workbooks are read to their last written row, not to the size the file declares (some writers declare fewer rows than they hold).
- Several worksheets: the sheet with the best header is read first; a sheet with the same header, or no header and the same number of columns, is appended as a continuation; any other sheet is listed as not imported, with the reason. Every row keeps its worksheet and its row number in that sheet. The user can choose one sheet instead.
- Header: title rows above the header are kept as notes and used as basis hints. A byte-order mark is removed. When the header has fewer labels than the data has columns (labels run together in one cell, or stray empty cells), the header is repaired only if the repair makes labels and data columns agree; the repair is reported and the mapping must be confirmed. Otherwise the header is left as written and the columns without a label are listed. A label is inferred from values only for an unambiguous identifier (DOI or link).
- Values are never changed to make a row pass; a row that fails closure or lacks a required value is listed with its reason.
- A name column with blank cells is suggested with medium confidence and a reason, never swapped silently for another column.

A file whose columns are time, gas species, flows and temperatures (a measured plant log) has no feedstock analysis. The analysis reports it as `dataset_kind = syngas_timeseries`, and the workflow registers and checks it as read: see [measured-timeseries.md](measured-timeseries.md).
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
