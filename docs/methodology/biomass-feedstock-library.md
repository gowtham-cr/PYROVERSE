# Feedstock library — data policy and records (M1)

Status: **Implemented 2026-11-29, awaiting team review**
Data file: [`data/seeds/feedstocks.json`](../../data/seeds/feedstocks.json) · Service: `backend/app/services/feedstocks.py` · API: `GET /api/v1/feedstocks`, `GET /api/v1/feedstocks/{id}`

## Purpose
Let users start a characterization from a published composition of a common agricultural residue instead of typing values, while keeping every number traceable to its source. The library contains **literature data**, not PYROVERSE measurements or estimates.

## Rules
1. **Values are copied exactly as published** and stored under `reported`. They are never rounded, adjusted, "corrected" or filled in. A test fails if any value loaded into the calculator differs from the published one.
2. **The basis is recorded** as the source states it. Where the source does not state it, `basis_note` gives the inference and the reason (for example, VM + ash + FC summing to 100 with moisture reported separately).
3. **Only consistent values are loaded** into the calculator (`inputs`):
   - published oxygen is *not* loaded when the source calculated it without subtracting ash; PYROVERSE then calculates O by difference including ash;
   - values the authors *assumed* (for example sulfur "considered nil") are not loaded;
   - correlation-based heating values are not loaded as measured HHV.
4. **A record is included only if its inputs pass PYROVERSE's closure checks as published** (default tolerance 0.5 wt%). Records that fail are listed under `screened_out` with the reason — they are not corrected.
5. **Every record cites its reference** (entry in `data/seeds/references.json`, seeded into the database) with DOI, table location and access date.
6. Where no verified record exists, the feedstock is listed under `no_verified_record` and the UI shows it as unavailable; users enter measured values.

## Records (version 2026-11-29)

| Record | Source | Location | Basis | Closure as published |
|---|---|---|---|---|
| Rice husk | Paethanom & Yoshikawa (2012), *Energies* 5(12):4941, doi:10.3390/en5124941 | Table 1 | Both analyses stated dry basis | Proximate 100.1 wt% |
| Coconut shell | Jiang, Morgan & Tsai (2024), *Materials* 17(12):3030, doi:10.3390/ma17123030 | Table 1 | Proximate stated dry; elemental basis not stated (treated dry) | Proximate 100.0; ultimate 100.05 wt% |
| Coconut shell | Nunes et al. (2021), *Applied Sciences* 11(1):20, doi:10.3390/app11010020 | Tables 2–3 | Not stated; dry inferred | Proximate 100.01 wt% |
| Sugarcane bagasse | Nunes et al. (2021), as above | Tables 2–3 | Not stated; dry inferred | Proximate 99.99 wt% |
| Sawdust (pine) | Zhang et al. (2022), *ACS Omega* 7(5):4245, doi:10.1021/acsomega.1c05907 | Table 1 | Proximate stated dry; elemental basis not stated (treated dry) | Proximate 100.0 wt% |

## Screened out

| Source | Reason |
|---|---|
| Jiang et al. (2024), rice husk | VM + ash + FC = 92.66 wt%, contradicting the paper's own FC = 100 − VM − ash |
| Ali et al. (2021), *Sustainability* 13(11):5942, rubberwood sawdust | Moisture + VM + FC + ash = 102.36 wt% on the stated as-received basis |
| Beidaghy Dizaji et al. (2019), *Applied Sciences* 9(6):1083, rice husk | Means of different data sets (n = 5–48), not one sample; sums 97.99 (proximate, db) and 86.34 (elements, daf) |

## Not yet covered
- **Wood chips** — no open-access source with a complete, consistent analysis was found in this search.
- Groundnut shell, corn stalks — not yet searched.
- The Phyllis2 database (TNO) could not be used: its web site's TLS certificate was invalid when accessed on 29 Nov 2026.

## Limitations
- Composition of a residue varies with variety, region, harvest and handling; a library record describes one published sample, not "the" feedstock. Several records per feedstock (as for coconut shell) show that spread.
- Treating an unstated elemental basis as dry basis is an interpretation, documented per record; it should be confirmed against the full papers.
- Chlorine has no input field; where a source reports it (rice husk record), it ends up inside oxygen by difference, as stated in the record notes.

## Verification
`backend/tests/test_feedstocks.py`: values copied exactly; every record passes closure; every reference resolves; target feedstocks covered or explicitly missing; screened-out records really fail; API traceability (record id stored with runs, edited values flagged).
