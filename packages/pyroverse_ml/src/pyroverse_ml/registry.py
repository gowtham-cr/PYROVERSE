"""Dataset and task registry of M7 (MSD docs/methodology/ml-baseline.md §2, §8).

Every entry records its source, licence and how it is used; datasets that are unsuitable are listed with the reason,
not silently dropped. Tasks without sufficient open experimental data are registered as pending.
"""

from __future__ import annotations

DATASETS = [
    {
        "id": "kijkarncharoensin_ultimate_v2",
        "title": "Ultimate_Analysis (biomass HHV and ultimate analysis, dry basis)",
        "authors": "A. Kijkarncharoensin",
        "year": 2022,
        "repository": "Mendeley Data",
        "doi": "10.17632/t8x96g88p3.2",
        "url": "https://data.mendeley.com/datasets/t8x96g88p3/2",
        "licence": "MIT",
        "companion_article": "Kijkarncharoensin & Innet, J. KMUTNB 34(2) (2024), doi:10.14416/j.kmutnb.2024.03.006",
        "data_origin": "experimental (literature compilation)",
        "status": "used",
        "use": "HHV baseline (hhv_ultimate_v1): sheets Qian2016, NhuchhenS2, GhugareS2",
        "compilations": [
            {
                "id": "qian2016",
                "citation": "H. Qian et al., J. Chem. Eng. Data 61, 4039–4045 (2016)",
                "doi": "10.1021/acs.jced.6b00537",
            },
            {
                "id": "nhuchhen2017",
                "citation": "D. R. Nhuchhen, M. T. Afzal, Bioengineering 4(1), 7 (2017)",
                "doi": "10.3390/bioengineering4010007",
            },
            {
                "id": "ghugare2014",
                "citation": "S. B. Ghugare et al., BioEnergy Res. 7, 681–692 (2014)",
                "doi": "10.1007/s12155-013-9393-5",
            },
        ],
        "traceability": "Rows trace to the published compilation; the workbook gives no original reference per row. "
        "The merged sheet's reference numbers do not match the published article and are not used.",
    },
    {
        "id": "kijkarncharoensin_proximate_v2",
        "title": "Proximate_Analysis (biomass HHV and proximate analysis, dry basis)",
        "authors": "A. Kijkarncharoensin",
        "year": 2022,
        "repository": "Mendeley Data",
        "doi": "10.17632/g36dhg826s.2",
        "url": "https://data.mendeley.com/datasets/g36dhg826s/2",
        "licence": "MIT",
        "data_origin": "experimental (literature compilation)",
        "status": "used",
        "use": "HHV-from-proximate baseline (hhv_proximate_v1, D-ML-10): sheets Qian2016, NhuchhenS2, GhugareS1",
        "compilations": [
            {
                "id": "qian2016",
                "citation": "H. Qian et al., J. Chem. Eng. Data 61, 4039–4045 (2016)",
                "doi": "10.1021/acs.jced.6b00537",
            },
            {
                "id": "nhuchhen2017",
                "citation": "D. R. Nhuchhen, M. T. Afzal, Bioengineering 4(1), 7 (2017)",
                "doi": "10.3390/bioengineering4010007",
            },
            {
                "id": "ghugare2014",
                "citation": "S. B. Ghugare et al., BioEnergy Res. 7, 681–692 (2014)",
                "doi": "10.1007/s12155-013-9393-5",
            },
        ],
        "traceability": "Rows trace to the published compilation; the workbook gives no original reference per row. "
        "Sheet DashtiS1 (no source attributed by the dataset author) and the merged sheet are not used.",
    },
    {
        "id": "gil2022_gasification",
        "title": "Biomass properties and gasification results dataset",
        "authors": "M. V. Gil, K. M. Jablonka, S. García, C. Pevida, B. Smit",
        "year": 2022,
        "repository": "Zenodo",
        "doi": "10.5281/zenodo.7358117",
        "url": "https://zenodo.org/records/7358117",
        "licence": "CC BY 4.0",
        "data_origin": "experimental (one laboratory study) + biomass properties copied from Phyllis",
        "status": "insufficient",
        "use": "Not trained: 30 runs from one study (mostly 1173 K); no study can be held out (D-ML-8).",
    },
    {
        "id": "mendeley_7g5gvgv2dv",
        "title": "Biomass gasification simulation dataset for ANN-based exergy and syngas quality prediction",
        "repository": "Mendeley Data",
        "url": "https://data.mendeley.com/datasets/7g5gvgv2dv/1",
        "licence": "CC BY 4.0",
        "data_origin": "simulated (Aspen Plus)",
        "status": "excluded",
        "use": "Excluded: simulation results, not experimental data (D-ML-1).",
    },
    {
        "id": "marcantonio2019",
        "title": "Operating conditions and steam gasification results",
        "authors": "V. Marcantonio, E. Bocci, D. Monarca",
        "year": 2019,
        "repository": "Zenodo",
        "doi": "10.5281/zenodo.5763622",
        "url": "https://zenodo.org/records/5763622",
        "licence": "CC BY 4.0",
        "data_origin": "supporting data of an Aspen Plus modelling paper",
        "status": "excluded",
        "use": "Excluded: model-oriented supporting data, not an experimental training set.",
    },
]

TASKS = [
    {
        "id": "hhv_ultimate",
        "task": "Biomass HHV from ultimate analysis",
        "targets": "HHV (MJ/kg, dry basis)",
        "status": "trained",
        "model_id": "ml.hhv_ultimate.baseline",
        "note": "Baseline on 720 curated measurements from three published compilations (MSD §3–§4).",
    },
    {
        "id": "hhv_proximate",
        "task": "Biomass HHV from proximate analysis",
        "targets": "HHV (MJ/kg, dry basis)",
        "status": "trained",
        "model_id": "ml.hhv_proximate.baseline",
        "note": "Baseline on 574 curated measurements from the same three compilations, same protocol (MSD §11).",
    },
    {
        "id": "gasification_composition",
        "task": "Gasification gas composition",
        "targets": "H₂, CO, CO₂, CH₄, gas yield, LHV",
        "status": "pending",
        "model_id": None,
        "note": "Pending: no open, licensed experimental dataset with at least three independent studies was found "
        "(the only candidate has 30 runs from one study). The pipeline accepts one when supplied.",
    },
    {
        "id": "pyrolysis_yields",
        "task": "Pyrolysis product yields",
        "targets": "Char, bio-oil, gas yields",
        "status": "pending",
        "model_id": None,
        "note": "Pending: no open, licensed multi-study experimental dataset was found.",
    },
]
