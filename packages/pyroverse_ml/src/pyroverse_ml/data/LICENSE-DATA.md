# Data notice: hhv_ultimate_v1

`hhv_ultimate_v1.csv` is a curated derivative (a subset of rows, deduplicated, with an added group label and data-origin column) of:

A. Kijkarncharoensin, "Ultimate_Analysis", Mendeley Data, version 2 (2022), doi:10.17632/t8x96g88p3.2, https://data.mendeley.com/datasets/t8x96g88p3/2. File `BiomassDataSetUltimate.xlsx`, SHA-256 `ff82a9e2e9d9bb9a36e58bacc863534b3d51f9e2f5b0686facbe10db0d9a10bb`. Companion article: A. Kijkarncharoensin and S. Innet, *J. KMUTNB* 34(2) (2024), doi:10.14416/j.kmutnb.2024.03.006.

The rows come from three compilations of published measurements reproduced in that workbook:
- H. Qian et al., *J. Chem. Eng. Data* 61, 4039–4045 (2016), doi:10.1021/acs.jced.6b00537;
- D. R. Nhuchhen and M. T. Afzal, *Bioengineering* 4(1), 7 (2017), doi:10.3390/bioengineering4010007;
- S. B. Ghugare et al., *BioEnergy Res.* 7, 681–692 (2014), doi:10.1007/s12155-013-9393-5.

Curation rules, exclusions and counts: `hhv_ultimate_v1_curation.json` and PYROVERSE MSD `docs/methodology/ml-baseline.md` §3. The curation script is `packages/pyroverse_ml/scripts/curate_hhv.py`.

The source dataset is distributed under the MIT License, as stated on its Mendeley Data record. That licence's permission notice, which the record reproduces:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

The standard MIT License continues with its warranty disclaimer, which applies here as well: the data are provided "as is", without warranty of any kind.

---

# Data notice: hhv_proximate_v1

`hhv_proximate_v1.csv` is a curated derivative (a subset of rows, deduplicated, with an added group label and data-origin column) of:

A. Kijkarncharoensin, "Proximate_Analysis", Mendeley Data, version 2 (2022), doi:10.17632/g36dhg826s.2, https://data.mendeley.com/datasets/g36dhg826s/2. File `BiomassDataSetProximate.xlsx`, SHA-256 `b0a1431910af629263ac27f6e14e3d65915a9bf0939c6f30f1f04ced166ff663`.

Rows come from sheets `Qian2016`, `NhuchhenS2` and `GhugareS1` (the same three published compilations listed above). Sheet `DashtiS1` (no source attributed by the dataset author) and the merged sheet are not used. Curation rules, exclusions and counts: `hhv_proximate_v1_curation.json` and `docs/methodology/ml-baseline.md` §11. The curation script is `packages/pyroverse_ml/scripts/curate_hhv_proximate.py`. Distributed under the MIT License as stated on the Mendeley Data record.
