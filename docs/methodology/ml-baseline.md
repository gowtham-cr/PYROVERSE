# MSD: AI models — data pipeline and baseline prediction (M7)

| | |
|---|---|
| Status | **Implemented and verified, 2026-11-30 (v1.0.0).** HHV baseline trained; gasification and pyrolysis models **pending** (insufficient open experimental data, §2). Defaults D-ML-1 … D-ML-9 (§8) await team confirmation. Results: §9. |
| Milestone | M7 (architecture §4: AI and data strategy) |
| Code | `packages/pyroverse_ml/` (curation, training, inference); `backend/app/api/v1/ml.py`; `frontend/src/features/ai/` |
| Rule | ML outputs carry provenance `ml_prediction`. They are never used by, and never replace, an engineering calculation (M1–M6) |

## 1. Scope

**Questions.** Which open experimental data exist for the platform's prediction tasks, and is any of it enough for a scientifically defensible baseline?

**Workflow (architecture §4):** collect → normalise → check → deduplicate → split by group → train candidates → compare → evaluate once on held-out data → register → serve with uncertainty and an applicability-domain check.

## 2. Datasets found (searched 2026-11-29)

| Dataset | Licence | Content | Use |
|---|---|---|---|
| A. Kijkarncharoensin, "Ultimate_Analysis", Mendeley Data v2 (2022), doi:10.17632/t8x96g88p3.2; companion article Kijkarncharoensin & Innet, *J. KMUTNB* 34(2) (2024), doi:10.14416/j.kmutnb.2024.03.006 | MIT | Excel workbook. Sheets `Qian2016`, `GhugareS2` and `NhuchhenS2` reproduce three published compilations of **measured** HHV with ultimate analysis (wt% dry basis); a merged sheet adds rows labelled with reference numbers that do not match the published article | **Used** (three source sheets; §3) |
| A. Kijkarncharoensin, "Proximate_Analysis", Mendeley Data v2, doi:10.17632/g36dhg826s.2 | MIT | Same structure, proximate analysis | Not used in v1 (D-ML-2) |
| M. V. Gil, K. M. Jablonka, S. García, C. Pevida, B. Smit, "Biomass properties and gasification results dataset", Zenodo (2022), doi:10.5281/zenodo.7358117 | CC BY 4.0 | 30 gasification runs from **one** laboratory study (mostly 1173 K), plus 76 biomass property sets copied from the Phyllis database with no gasification results | **Insufficient** for gasification ML: one study cannot be held out (D-ML-8) |
| Mendeley Data 7g5gvgv2dv | CC BY 4.0 | Aspen Plus **simulation** results | Excluded: not experimental |
| V. Marcantonio, E. Bocci, D. Monarca, Zenodo (2019), doi:10.5281/zenodo.5763622 | CC BY 4.0 | Supporting data of an Aspen Plus modelling paper | Not experimental training data |
| Ascher et al. (2022) gasification compilation | Not openly available | — | Not found |

No open, licensed, multi-study experimental dataset was found for **gasification gas composition** or **pyrolysis yields**. Those tasks stay pending. The pipeline accepts such a dataset when one is supplied (D-ML-8).

## 3. HHV dataset (v1)

**Sources.** Three compilations, each traceable to a published article (DOIs from Crossref):

| Source ID | Compilation | Rows in sheet |
|---|---|---|
| `qian2016` | H. Qian et al., *J. Chem. Eng. Data* 61, 4039–4045 (2016), doi:10.1021/acs.jced.6b00537 | 78 |
| `ghugare2014` | S. B. Ghugare et al., *BioEnergy Res.* 7, 681–692 (2014; online 2013), doi:10.1007/s12155-013-9393-5 | 536 |
| `nhuchhen2017` | D. R. Nhuchhen and M. T. Afzal, *Bioengineering* 4(1), 7 (2017), doi:10.3390/bioengineering4010007 | 206 |

**Traceability limits.**
- The sheet-to-article mapping is inferred from the sheet names and the authors' reference list.
- Each compilation in turn collects measurements from earlier papers. The workbook does **not** give the original reference for each row, so traceability ends at the compilation.
- The merged sheet's reference numbers cannot be resolved (they do not match the published article), so that sheet is not used.

**Data origin.** `experimental (literature compilation)`: measured HHV (MJ/kg, dry basis) and ultimate analysis C, H, O, N, S (wt%, dry basis) on every row.

**Curation (D-ML-3), applied in this order:**
1. **Parse.** Header shifts in `NhuchhenS2` are corrected by position.
2. **Reject** rows with a missing value, C + H + O + N + S outside 40–100.5 wt%, or HHV outside 5–40 MJ/kg. Where ash is given (`qian2016`, `nhuchhen2017`), also reject rows with |C + H + O + N + S + ash − 100| > 2 wt% (inconsistent basis).
3. **Deduplicate.**
   - Exact duplicates: C, H, O, N, S and HHV equal to 0.01.
   - Cross-compilation near-duplicates: the same normalised feedstock name, |ΔHHV| ≤ 0.1 MJ/kg and |ΔC|, |ΔH|, |ΔO| ≤ 1.5 wt%.
   - These are the same measurement copied by several compilations. The first occurrence is kept, in source order `qian2016`, `nhuchhen2017`, `ghugare2014`.
4. **Group label.** The normalised feedstock name: lower case, parenthetical notes removed, punctuation collapsed, plural "s" removed.

The curated dataset, with its exclusion log and the SHA-256 of the source workbook, is stored in the package (`pyroverse_ml/data/`). The curation script regenerates it from the workbook.

## 4. Evaluation protocol (fixed before training, D-ML-4 … D-ML-6)

**Features:** C, H, O, N, S (wt% dry). **Target:** HHV (MJ/kg dry). Ash is not used, because one source does not report it.

**Splits (no leakage):**
- **Hold-out test set:** 20 % of feedstock-name groups, drawn by `GroupShuffleSplit(random_state=20261129)`. Never used for training, model selection or interval calibration.
- **Validation:** 5-fold `GroupKFold` on the training groups, for model selection.
- **External check, leave-one-compilation-out:** train on two compilations and test on the third. Feedstock names that also occur in the test compilation are removed from training. Reported for the selected model type.

Grouping by feedstock name keeps all measurements of one feedstock on one side of every split, which defeats copies that survive deduplication.

**Candidates.** Fixed hyperparameters, no search, so this is a baseline:
- ordinary least squares (linear);
- random forest: 300 trees, `min_samples_leaf=2`, `random_state=0`;
- histogram gradient boosting: `max_iter=300`, `learning_rate=0.05`, `random_state=0`.

**Selection.** Lowest mean validation MAE. The selected model is refitted on the whole training set. **All** candidates are then reported on the test set, so the winner is not reported alone.

**Metrics.** MAE, RMSE and R², from scikit-learn, as obtained.

**Reference, not ML.** The Channiwala & Parikh (2002) correlation (M1, HV-3) on the same test rows, with ash = max(0, 100 − ΣCHONS).
- This approximation is exact only where O was determined by difference.
- Some compiled measurements may be among the ~225 points the correlation was fitted to, which would favour the correlation.

## 5. Uncertainty and applicability domain (D-ML-6, D-ML-7)

**90 % prediction interval: split-conformal on group-out-of-fold residuals.**
- The selected model's absolute out-of-fold residuals from the 5 training folds give q, the ⌈(n + 1)·0.9⌉-th smallest value.
- Interval: prediction ± q.
- The empirical coverage on the test set is reported. Coverage is guaranteed only for data exchangeable with the training data.

**Applicability domain.** A prediction is flagged **out of domain** when either holds:
- an input lies outside the training range of that element;
- the standardised Euclidean distance to the nearest training point exceeds the 95th percentile of the training points' leave-one-out nearest-neighbour distances.

Out-of-domain predictions are still shown, with the warning.

## 6. Serving

- **Training.** The model is trained deterministically from the stored curated dataset when first used. The training metrics (the model card) are computed in the running environment and served with every prediction.
- **API.**
  - `GET /api/v1/ml/datasets`: registry, licences, curation counts.
  - `GET /api/v1/ml/models`: model cards, including the pending tasks.
  - `POST /api/v1/ml/hhv/predict`: C, H, O, N, S, or a saved M1 run.
- **Separation.** Responses carry `provenance: ml_prediction`. No engineering endpoint calls the ML package.
- **Interface.** The AI models page shows tasks and status, the dataset registry, the model card (validation, test, leave-one-compilation-out, reference correlation, coverage), a parity plot of the test set and a prediction form. Predictions are labelled ML and kept apart from the engineering HHV.

## 7. Assumptions

1. Compiled HHVs are gross, dry basis, as labelled by the dataset author.
2. Feedstock name identifies a material group. Different names for the same material can still leak across splits; this is a stated limitation.
3. The three compilations are treated as independent sources after deduplication.

## 8. Defaults (awaiting team confirmation)

| ID | Default |
|---|---|
| D-ML-1 | Train only on open, licensed, experimental data with a published source; no synthetic or simulated rows |
| D-ML-2 | v1 task: HHV from ultimate analysis. The proximate-analysis workbook is deferred: it overlaps heavily with the same compilations, and the M1 estimate uses ultimate analysis |
| D-ML-3 | Curation rules of §3 |
| D-ML-4 | Grouped splits by feedstock name; 20 % hold-out test set; 5-fold grouped validation; leave-one-compilation-out check |
| D-ML-5 | Baseline candidates with fixed hyperparameters; selection by validation MAE only |
| D-ML-6 | 90 % split-conformal interval from grouped out-of-fold residuals |
| D-ML-7 | Applicability domain from element ranges and nearest-neighbour distance |
| D-ML-8 | Gasification and pyrolysis models pending until a multi-study open experimental dataset (at least three independent studies) is available |
| D-ML-9 | Models trained deterministically at first use from the stored dataset; no binary model files in the repository |

## 9. Results (single run of the fixed protocol, 2026-11-30)

**Curation.**
- 820 rows read: `qian2016` 78, `nhuchhen2017` 206, `ghugare2014` 536.
- Excluded: 96 duplicates, 3 rows with C + H + O + N + S outside 40–100.5 wt%, and 1 with an inconsistent basis.
- **720 rows kept** in **579 feedstock groups**: `qian2016` 78, `nhuchhen2017` 203, `ghugare2014` 439.

**Split.**
- Train: 576 rows, 463 groups. Test: 144 rows, 116 groups.
- No group appears in both (asserted).

**Validation and test.** MAE and RMSE in MJ/kg, dry basis.

| Model | Validation MAE, mean ± sd of 5 grouped folds | Folds | Test MAE | Test RMSE | Test R² |
|---|---|---|---|---|---|
| Linear regression | 0.757 ± 0.092 | 0.686, 0.742, 0.664, 0.801, 0.892 | 0.708 | 0.994 | 0.860 |
| **Random forest (selected, served)** | **0.677 ± 0.065** | 0.600, 0.748, 0.634, 0.662, 0.739 | 0.699 | 0.996 | 0.859 |
| Gradient boosting | 0.778 ± 0.083 | 0.708, 0.848, 0.690, 0.767, 0.879 | 0.702 | 0.980 | 0.864 |
| Channiwala & Parikh 2002 (reference, not ML) | — | — | 0.770 | 1.077 | 0.835 |

**Leave-one-compilation-out**, random forest, with shared feedstock names removed from training:

| Held out | Train rows | Test rows | MAE | RMSE | R² |
|---|---|---|---|---|---|
| Ghugare et al. 2014 | 214 | 439 | 1.440 | 2.880 | 0.480 |
| Nhuchhen & Afzal 2017 | 461 | 203 | 0.801 | 1.100 | 0.622 |
| Qian et al. 2016 | 575 | 78 | 0.382 | 0.561 | 0.836 |

**Uncertainty and domain.**
- 90 % interval: ±1.615 MJ/kg, with an empirical test coverage of 90.3 % (130 of 144).
- Applicability domain: C 14.6–92.7, H 0.03–11.6, O 1.0–81.8, N 0–11.6, S 0–7.2 wt%; nearest-neighbour threshold 1.26 (standardised). 96.5 % of test rows are in domain.

**Reproducibility.** Training is deterministic: two runs give identical model cards (asserted in a test).
- A trial with the trees fitted in parallel changed results only at the 10⁻¹⁶ level (summation order).
- It was reverted to keep exact reproducibility.

**Interpretation, stated plainly:**
- On unseen feedstock groups, all three ML candidates reach a test MAE of 0.70–0.71 MJ/kg. The established Channiwala & Parikh correlation reaches 0.77 MJ/kg.
- The improvement is about 0.07 MJ/kg, and the ML candidates are indistinguishable from each other and from linear regression on this test set.
- Generalisation to a compilation not represented in training is much weaker (R² 0.48 for Ghugare et al., whose range includes chars up to 93 % C).
- The baseline is useful as an interval-bearing, domain-checked estimate. It is **not** evidence that ML outperforms the correlation in general, and it does not replace a measured HHV.

### 9.1 Automated tests

- **ML package:** `packages/pyroverse_ml/tests/test_hhv.py`, 10 tests.
  - Curated data: source hash, counts, ranges, no duplicates, data origin.
  - Grouped, disjoint, deterministic split.
  - Selection on validation only, with all candidates reported.
  - Test metrics recomputed from the held-out predictions.
  - Conformal half-width equals the out-of-fold quantile.
  - Leave-one-compilation-out training excludes shared names.
  - Determinism.
  - The reference equals M1's correlation.
  - Predictions labelled ML, with interval and domain flag.
  - Pending tasks and excluded simulated data in the registry.
- **Backend:** `backend/tests/test_ml.py`, 6 tests.
  - Registry and curation.
  - Model card.
  - Prediction from a composition and from a saved run.
  - Refusals.
  - Only the ML service imports `pyroverse_ml`.
- **Frontend:** `frontend/src/features/ai/AiPage.test.tsx`, 3 tests.

## 10. Limitations

- **Traceability ends at the compilation level** (§3). Compilations may contain transcription errors that cannot be checked against the original papers here.
- **Feature set.** Ultimate analysis only. Ash, moisture, the analysis standard and the calorimeter procedure are not features.
- **Domain.** The compilations include chars and some non-lignocellulosic materials; the applicability domain reflects the data, not the platform's feedstocks.
- **Uncertainty.** The intervals assume exchangeability and are not conditional on the input.
- **Separation from engineering calculations.** ML HHV predictions do not replace measured HHV or the labelled M1 estimate. They are not used by M2–M6.
- **No gasification or pyrolysis ML** in v1 (§2).

## 11. HHV from proximate analysis (D-ML-10, added 2026-12-04)

Code: `packages/pyroverse_ml/src/pyroverse_ml/hhv_proximate.py`, curation script `scripts/curate_hhv_proximate.py`, API `POST /api/v1/ml/hhv-proximate/predict`.

- **Dataset (`hhv_proximate_v1`).** Curated from A. Kijkarncharoensin, "Proximate_Analysis", Mendeley Data v2 (2022), doi:10.17632/g36dhg826s.2 (MIT), sheets `Qian2016`, `NhuchhenS2` and `GhugareS1` (`DashtiS1` and the merged sheet excluded).
- **Curation (§11.1).** 666 rows read → 5 excluded (VM + FC + ash outside 100 ± 2 wt% dry basis), 87 duplicates removed → **574 rows kept** in **463 feedstock groups** (`qian2016` 78, `nhuchhen2017` 203, `ghugare2014` 293).
- **Features:** VM, FC, ASH (wt% dry basis). **Target:** HHV (MJ/kg dry basis). **Reference (not ML):** Parikh, Channiwala & Ghosal (2005), *Fuel* 84(5), 487–494, doi:10.1016/j.fuel.2004.10.010 (`HHV = 0.3536·FC + 0.1559·VM − 0.0078·ASH`).
- **Split (same fixed protocol as §4):** Train 457 rows (370 groups), Test 117 rows (93 groups), disjoint groups asserted.
- **Measured results (as obtained, deterministic):**
  - Validation MAE (5 grouped folds): random forest **0.903 ± 0.097** (selected, served), linear 0.907 ± 0.105, gradient boosting 1.019 ± 0.101 MJ/kg.
  - Held-out test: random forest **MAE 0.987, RMSE 1.330, R² 0.874**; linear MAE 1.046 (R² 0.863); gradient boosting MAE 1.074 (R² 0.826); Parikh et al. (2005) reference MAE 1.097, RMSE 1.464, R² 0.847.
  - Leave-one-compilation-out (random forest): `ghugare2014` MAE 1.977 (R² 0.260, n = 293); `nhuchhen2017` MAE 0.923 (R² 0.559, n = 203); `qian2016` MAE 0.885 (R² 0.244, n = 78).
  - 90 % split-conformal interval: ±1.853 MJ/kg, empirical test coverage 85.5 %, 94.9 % of test rows in domain.

## 12. Evaluation reports and prediction provenance (added 2026-12-04/05)

Code: `packages/pyroverse_ml/src/pyroverse_ml/evaluation.py`, served inside `GET /api/v1/ml/models`. Nothing in `evaluation.py` selects, tunes or changes a served model.

- **Grouped-bootstrap 95 % CIs** (2,000 resamples over test feedstock groups, seed 20261204):
  - Ultimate HHV: paired test MAE difference (random forest − Channiwala & Parikh) = **−0.072 MJ/kg [−0.207, +0.057]** → **not distinguishable**.
  - Proximate HHV: paired test MAE difference (random forest − Parikh et al. 2005) = **−0.110 MJ/kg [−0.278, +0.065]** → **not distinguishable**.
- **Conformal coverage diagnostics:** empirical coverage across nominal levels (50 %, 80 %, 90 %, 95 %), by compilation, by applicability-domain status, and under leave-one-compilation-out shift.
- **Leakage & label-noise sensitivity audits:** flags test rows within 0.1 wt% of a training row under another feedstock name (ultimate: 5 rows; proximate: 10 rows) and recomputes test metrics without them; quantifies near-identical-composition HHV spread across groups (median |ΔHHV| 0.465 MJ/kg ultimate, 0.571 MJ/kg proximate).
- **Validation-only feature experiment:** evaluates derived features (`H/C`, `O/C` for ultimate; `FC/VM` for proximate) on the 5 training folds only; reported, `adopted = false`.
- **Prediction provenance (added 2026-12-05):** every `/ml/hhv/predict` and `/ml/hhv-proximate/predict` response carries `model_id`, `model_version`, `dataset`, `dataset_sha256`, `selected_algorithm`, and `provenance: "ml_prediction"`.
- **Physics-based anomaly checks (decision A-2, added 2026-12-05):** implemented in `pyroverse_sim.calc.anomaly` and served at `POST /api/v1/calc/anomaly` with `provenance: "engineering_calculation"` (zero ML imports).
