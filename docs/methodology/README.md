# Model Specification Documents (MSD)

Every engineering model is specified here **before** it is implemented, and implementation starts only after the project team approves the MSD.

Create one file per model: `docs/methodology/<area>-<model>.md`, using the template below.

---

## Template

```markdown
# MSD: <model name>

Status: Draft | Approved (date, by) | Superseded
Milestone: M<n>
Code location: packages/pyroverse_sim/<module>

## 1. Purpose
What the model calculates and which SRS requirement it serves.

## 2. References
Full citations with DOI. Primary source for every equation and parameter.

## 3. Governing equations
Each equation with symbols, units and the reference (paper, equation number).

## 4. Parameters
| Symbol | Value | Unit | Source (paper, table) | Notes |

## 5. Inputs and outputs
Name, unit, basis, allowed range, provenance tag of each output.

## 6. Assumptions
Numbered list. Each assumption appears in the model card and reports.

## 7. Validity range and limitations
Where the model is known to apply, where it fails, what the UI warns about.

## 8. Numerical method
Solver, tolerances, convergence criteria.

## 9. Verification plan
Analytical checks, conservation checks, cross-model checks.

## 10. Literature reproduction
Which published model results are reproduced, with tolerances.

## 11. Experimental validation
Independent experimental datasets (never used for calibration), metrics to report.
```
