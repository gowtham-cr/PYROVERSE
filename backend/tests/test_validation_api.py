"""Tests for the Researcher experimental vs. simulated gasification validation endpoint."""

from __future__ import annotations

import math


def test_gasification_validation_endpoint_returns_real_gil2022_benchmark(client) -> None:
    res = client.get("/api/v1/validation/gasification")
    assert res.status_code == 200
    body = res.json()

    assert body["dataset_id"] == "gil2022_gasification"
    assert body["doi"] == "10.5281/zenodo.7358117"
    assert body["license"] == "CC-BY-4.0"
    assert len(body["file_sha256"]) == 64
    assert body["model_id"] == "gasification.equilibrium.gibbs_0d"
    assert body["n_runs"] == 30
    assert body["n_feedstocks"] >= 8
    assert len(body["rows"]) == 30
    assert len(body["metrics"]) == 5
    assert len(body["limitations"]) >= 2

    # Every metric must be finite, non-negative MAE/RMSE, and computed across all 30 runs.
    for m in body["metrics"]:
        assert m["n"] == 30
        assert math.isfinite(m["mae"]) and m["mae"] >= 0
        assert math.isfinite(m["rmse"]) and m["rmse"] >= m["mae"]
        assert math.isfinite(m["mean_bias"])

    # Every run must conserve mass to machine tolerance and have real measured + simulated values.
    for row in body["rows"]:
        assert abs(row["mass_residual"]) < 1e-6
        assert row["temperature_c"] > 500
        assert row["exp_h2_pct"] > 0 and row["sim_h2_pct"] > 0
        assert row["exp_co_pct"] > 0 and row["sim_co_pct"] > 0
        assert row["exp_gas_yield"] > 0 and row["sim_gas_yield"] > 0
