"""Engineering calculation engine (M5): streams, balances and gas-stream operations on actual model outputs.

Specification: docs/methodology/engineering-calculation-engine.md.
"""

from pyroverse_sim.calc.adapters import audit_flowsheet, flowsheet_streams, route_for_gasification, route_for_pyrolysis
from pyroverse_sim.calc.anomaly import (
    ANOMALY_MODEL_ID,
    ANOMALY_MODEL_VERSION,
    AnomalyFinding,
    AnomalyReport,
    check_biomass_anomalies,
    check_process_anomalies,
)
from pyroverse_sim.calc.balance import CROSS_CHECK_TOL, ENERGY_TOL, MASS_TOL, Audit, Balance, UnitSpec, audit, balance
from pyroverse_sim.calc.operations import OperationResult, heat_exchange, mix, operable
from pyroverse_sim.calc.properties import T_MAX_C, T_MIN_C, CalcError, dew_point_c, water_vapour_pressure_pa
from pyroverse_sim.calc.streams import Component, Stream, elements, energy, gas_properties, mass_kg_h

MODEL_ID = "calc.engine"
MODEL_VERSION = "1.0.0"

__all__ = [
    "ANOMALY_MODEL_ID",
    "ANOMALY_MODEL_VERSION",
    "CROSS_CHECK_TOL",
    "ENERGY_TOL",
    "MASS_TOL",
    "MODEL_ID",
    "MODEL_VERSION",
    "T_MAX_C",
    "T_MIN_C",
    "AnomalyFinding",
    "AnomalyReport",
    "Audit",
    "Balance",
    "CalcError",
    "Component",
    "OperationResult",
    "Stream",
    "UnitSpec",
    "audit",
    "audit_flowsheet",
    "balance",
    "check_biomass_anomalies",
    "check_process_anomalies",
    "dew_point_c",
    "elements",
    "energy",
    "flowsheet_streams",
    "gas_properties",
    "heat_exchange",
    "mass_kg_h",
    "mix",
    "operable",
    "route_for_gasification",
    "route_for_pyrolysis",
    "water_vapour_pressure_pa",
]
