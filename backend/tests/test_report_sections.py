"""Report text computed from a saved workflow: limitations and conclusions follow what actually ran."""

from __future__ import annotations

from types import SimpleNamespace

from app.services.report_sections import conclusions, limitations

# Arbitrary test values, not results.


def _wf(statuses: dict[str, str], *, m8: dict | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        module_statuses=[
            {
                "module": k,
                "status": v,
                "message": "Blocked: no inputs. Needs an ultimate analysis." if v == "blocked" else "ok",
            }
            for k, v in statuses.items()
        ],
        dataset_summary={"accepted_count": 2, "total_rows": 3},
        results={
            "comparison_table": [{"name": "a", "m4_cge_lhv_pct": 80.0}, {"name": "b", "m4_cge_lhv_pct": 90.0}],
            "feedstocks": [{"name": "a", "m8": {"recommended_candidate": m8}}] if m8 else [],
        },
        code_version="test",
    )


def test_model_caveats_are_given_only_for_models_that_ran():
    ran = limitations(_wf({"M2": "completed", "M4": "completed", "M8": "completed"}))
    assert any("Gil et al. 2022" in x for x in ran) and any("oak-sawdust" in x for x in ran)
    assert any("exhaustive search" in x for x in ran)
    blocked = limitations(_wf({"M2": "blocked", "M4": "blocked", "M8": "blocked"}))
    assert not any("Gil et al. 2022" in x or "oak-sawdust" in x or "exhaustive search" in x for x in blocked)
    assert "M4 blocked: needs an ultimate analysis." in blocked


def test_a_cold_gas_efficiency_above_100_percent_is_explained_with_its_external_heat():
    text = conclusions(
        _wf({"M8": "completed"}, m8={"temperature_c": 1100.0, "equivalence_ratio": 0.2, "cge": 1.03, "q_plus": 4.0})
    )
    m8 = next(x for x in text if x.startswith("M8 for a"))
    assert "CGE 103.0 %" in m8 and "Q+ 4 MJ/kg" in m8 and "counts the fuel's LHV alone" in m8
    plain = conclusions(
        _wf({"M8": "completed"}, m8={"temperature_c": 850.0, "equivalence_ratio": 0.3, "cge": 0.8, "q_plus": 0.0})
    )
    assert "counts the fuel's LHV alone" not in next(x for x in plain if x.startswith("M8 for a"))


class _Pdf:
    """Records report calls instead of drawing them."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str]] = []

    def heading(self, text: str) -> None:
        self.calls.append(("heading", text))

    def paragraph(self, text: str, **_: object) -> None:
        self.calls.append(("paragraph", text))

    def kv_table(self, pairs: list[tuple[str, str]]) -> None:
        self.calls.append(("kv", str(pairs)))

    def bar_chart(self, title: str, items: list, unit: str) -> None:
        self.calls.append(("chart", title))


def test_values_equal_for_every_feedstock_are_explained_not_drawn_as_a_comparison():
    from app.services.report_sections import add_closing_sections

    wf = _wf({"M2": "completed", "M4": "completed"})
    wf.results["comparison_table"] = [
        {"name": "a", "m2_char_yield_daf": 0.301, "m4_cge_lhv_pct": 80.0},
        {"name": "b", "m2_char_yield_daf": 0.301, "m4_cge_lhv_pct": 90.0},
    ]
    pdf = _Pdf()
    add_closing_sections(pdf, wf)
    charts = [t for kind, t in pdf.calls if kind == "chart"]
    assert any("cold gas efficiency" in t for t in charts)
    assert not any("char yield" in t for t in charts)
    note = next(t for kind, t in pdf.calls if kind == "paragraph" and "char yield" in t)
    assert "0.301" in note and "all 2 feedstocks" in note and "do not depend on composition" in note


def test_a_long_comparison_is_charted_in_part_and_says_so_and_equal_values_count_every_feedstock():
    from app.services.report_sections import add_closing_sections

    wf = _wf({"M1": "completed", "M2": "completed"})
    wf.results["comparison_table"] = [
        {"name": f"f{i}", "hhv_db_mj_kg": 18.0 + i * 0.1, "m2_char_yield_daf": 0.301 if i < 25 else None}
        for i in range(59)
    ]
    pdf = _Pdf()
    add_closing_sections(pdf, wf)
    hhv = next(t for kind, t in pdf.calls if kind == "chart" and "heating value" in t)
    assert "first 20 of 59" in hhv
    note = next(t for kind, t in pdf.calls if kind == "paragraph" and "char yield" in t)
    assert "all 25 feedstocks" in note
