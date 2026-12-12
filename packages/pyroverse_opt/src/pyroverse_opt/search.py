"""NSGA-II search wrapper (pymoo 0.6.2) and 2D grid enumeration (MSD optimization.md §6–§8, §11.4, §16).

Uses pymoo's ask-and-tell interface so every generation/batch can be persisted transactionally, checked against
cooperative cancellation, checked against the per-batch and cumulative abort rules (§8.4), and bounded by the
study time budget with its adaptive verification reserve (§7.2–§7.3).
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Literal

import numpy as np

from pyroverse_opt.evaluate import Evaluation, StudyFeed, evaluate
from pyroverse_opt.pareto import non_dominated_indices, scaled_igd
from pyroverse_opt.problems import Classified, G1Problem, StudyError, abort_reason

POP_MIN = 12
POP_MAX = 200
GEN_MIN = 1
GEN_MAX = 500
REPEATS_MIN = 1
REPEATS_MAX = 5
N_MAX = 10_000
"""Evaluation ceiling per study (X-6, D-OP-11): pop_size * n_gen * repeats <= N_MAX."""

DEFAULT_POP_SIZE = 40
DEFAULT_N_GEN = 50
DEFAULT_SEED = 42
DEFAULT_REPEATS = 1
DEFAULT_T_STUDY_MAX_S = 1500.0  # PD-7: 25 minutes
DEFAULT_MARGIN_S = 300.0  # G-1: 1800 - 1500
DEFAULT_VARIANCE_FACTOR = 2.0  # D-OP-13: provisional, recorded per study
DEFAULT_GRID_MIN_SIDE = 9
DEFAULT_GRID_MAX_SIDE = 25


@dataclass(frozen=True)
class SearchConfig:
    """Validated NSGA-II study settings (MSD §6, §7, §18)."""

    pop_size: int = DEFAULT_POP_SIZE
    n_gen: int = DEFAULT_N_GEN
    seed: int = DEFAULT_SEED
    repeats: int = DEFAULT_REPEATS
    max_evaluations: int | None = None
    time_budget_s: float = DEFAULT_T_STUDY_MAX_S
    margin_s: float = DEFAULT_MARGIN_S
    variance_factor: float = DEFAULT_VARIANCE_FACTOR
    grid_check_side: int | None = None
    """Grid points per axis for the 2D grid check (None = derived from the adaptive reserve)."""

    def __post_init__(self) -> None:
        if not isinstance(self.pop_size, int) or not (POP_MIN <= self.pop_size <= POP_MAX):
            raise StudyError("algorithm.pop_size", f"must be an integer between {POP_MIN} and {POP_MAX}")
        if not isinstance(self.n_gen, int) or not (GEN_MIN <= self.n_gen <= GEN_MAX):
            raise StudyError("algorithm.n_gen", f"must be an integer between {GEN_MIN} and {GEN_MAX}")
        if not isinstance(self.repeats, int) or not (REPEATS_MIN <= self.repeats <= REPEATS_MAX):
            raise StudyError("algorithm.repeats", f"must be an integer between {REPEATS_MIN} and {REPEATS_MAX}")
        if not isinstance(self.seed, int) or self.seed < 0 or self.seed > 2**31 - 1:
            raise StudyError("algorithm.seed", "must be a non-negative 32-bit integer")
        planned = self.pop_size * self.n_gen * self.repeats
        if planned > N_MAX:
            raise StudyError(
                "algorithm",
                f"population ({self.pop_size}) × generations ({self.n_gen}) × repeats ({self.repeats}) = {planned} "
                f"exceeds the evaluation ceiling of {N_MAX}",
            )
        if self.max_evaluations is not None:
            if not isinstance(self.max_evaluations, int) or self.max_evaluations < self.pop_size:
                raise StudyError("algorithm.max_evaluations", "must be at least the population size")
            if self.max_evaluations > N_MAX:
                raise StudyError("algorithm.max_evaluations", f"must not exceed the evaluation ceiling {N_MAX}")
        if (
            not math.isfinite(self.time_budget_s)
            or self.time_budget_s <= 0
            or self.time_budget_s > DEFAULT_T_STUDY_MAX_S
        ):
            raise StudyError(
                "algorithm.time_budget_s",
                f"must be > 0 and at most {DEFAULT_T_STUDY_MAX_S:g} s (25 minutes, PD-7)",
            )
        if not math.isfinite(self.variance_factor) or self.variance_factor < 1.0:
            raise StudyError("algorithm.variance_factor", "must be at least 1.0")
        if self.grid_check_side is not None and (
            not isinstance(self.grid_check_side, int) or not (0 <= self.grid_check_side <= 121)
        ):
            raise StudyError("algorithm.grid_check_side", "must be an integer between 0 and 121")

    @property
    def eval_cap(self) -> int:
        planned = self.pop_size * self.n_gen * self.repeats
        return min(planned, self.max_evaluations) if self.max_evaluations is not None else planned


@dataclass
class CandidateRecord:
    """One archived evaluation produced during search, grid check, neighbour check or re-evaluation."""

    ordinal: int
    batch: int
    source: Literal["search", "grid", "neighbour", "reeval"]
    temperature_c: float
    equivalence_ratio: float
    evaluation: Evaluation
    classified: Classified
    repeat: int = 0

    @property
    def obj_min(self) -> tuple[float, float] | None:
        if self.classified.outcome != "ok" or self.evaluation.cge is None or self.evaluation.q_plus is None:
            return None
        return (-self.evaluation.cge, self.evaluation.q_plus)


@dataclass
class SearchResult:
    candidates: list[CandidateRecord]
    termination_reason: Literal["generations", "evaluations", "budget", "cancelled", "aborted"]
    abort_detail: str | None
    pymoo_version: str
    operators: dict
    elapsed_s: float
    mean_eval_s: float
    batches_completed: int
    grid_side_planned: int
    n_feasible: int
    n_infeasible: int
    n_refused: int
    n_failed: int
    repeat_fronts: list[list[tuple[float, float]]] = field(default_factory=list)


def derive_time_budget(job_timeout_s: float, margin_s: float = DEFAULT_MARGIN_S) -> float:
    """T_study = min(1500 s, job_timeout_s - margin_s) (MSD §7.2, PD-7, X-8)."""
    avail = job_timeout_s - margin_s
    if avail <= 0:
        raise StudyError(
            "algorithm.time_budget_s",
            f"job_timeout_s ({job_timeout_s:g} s) does not exceed the safety margin ({margin_s:g} s)",
        )
    return float(min(DEFAULT_T_STUDY_MAX_S, avail))


def adaptive_reserve_s(
    n_front: int,
    n_grid: int,
    mean_eval_s: float,
    variance_factor: float = DEFAULT_VARIANCE_FACTOR,
    n_var: int = 2,
) -> float:
    """R = (N_front * (1 + 2n) + N_grid) * c * f (MSD §7.3, G-2)."""
    return float((n_front * (1 + 2 * n_var) + n_grid) * mean_eval_s * variance_factor)


def choose_grid_side(
    remaining_s: float,
    mean_eval_s: float,
    variance_factor: float = DEFAULT_VARIANCE_FACTOR,
    explicit_side: int | None = None,
) -> int:
    """Pick the uniform grid side (points per axis) fitting the grid-check share of remaining budget (D-OP-7b)."""
    if explicit_side is not None:
        return explicit_side
    if mean_eval_s <= 0 or remaining_s <= 0:
        return DEFAULT_GRID_MIN_SIDE
    # Allow up to 40% of remaining budget for the grid check, clamped to [9, 25] per axis (81–625 points).
    budget_evals = (0.4 * remaining_s) / (mean_eval_s * variance_factor)
    side = int(math.floor(math.sqrt(max(0.0, budget_evals))))
    return max(DEFAULT_GRID_MIN_SIDE, min(DEFAULT_GRID_MAX_SIDE, side))


def _make_nsga2(pop_size: int):
    import pymoo
    from pymoo.algorithms.moo.nsga2 import NSGA2
    from pymoo.operators.sampling.lhs import LHS

    algo = NSGA2(pop_size=pop_size, sampling=LHS(), eliminate_duplicates=True)
    cx = algo.mating.crossover
    mut = algo.mating.mutation
    operators = {
        "method": "NSGA-II",
        "sampling": "LHS",
        "eliminate_duplicates": True,
        "crossover": {
            "type": type(cx).__name__,
            "prob": float(cx.prob.value),
            "eta": float(cx.eta.value),
        },
        "mutation": {
            "type": type(mut).__name__,
            "prob": float(mut.prob.value),
            "eta": float(mut.eta.value),
        },
    }
    return algo, pymoo.__version__, operators


def pymoo_defaults() -> dict:
    """Return the installed pymoo version and NSGA-II default operator parameters (for /optimize/catalog)."""
    _, ver, ops = _make_nsga2(DEFAULT_POP_SIZE)
    return {"pymoo_version": ver, **ops}


def run_nsga2(
    feed: StudyFeed,
    problem: G1Problem,
    config: SearchConfig,
    *,
    evaluator: Callable[[StudyFeed, object, float, float], Evaluation] = evaluate,
    should_cancel: Callable[[], bool] | None = None,
    on_batch: Callable[[int, list[CandidateRecord], float, float, int], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> SearchResult:
    """Execute G1 NSGA-II optimization in batches using pymoo's ask-and-tell loop.

    Callbacks:
    - ``should_cancel()``: polled before each batch; if True, stops cleanly with ``termination_reason="cancelled"``.
    - ``on_batch(batch_idx, batch_records, elapsed_s, mean_eval_s, front_size)``: invoked after each batch so the
      caller can write the batch transactionally, update heartbeats and report progress.
    """
    from pymoo.core.problem import Problem
    from pymoo.termination import get_termination

    t_lo, t_hi = problem.bounds["temperature_c"]
    er_lo, er_hi = problem.bounds["equivalence_ratio"]
    xl = np.array([t_lo, er_lo], dtype=float)
    xu = np.array([t_hi, er_hi], dtype=float)

    t0 = clock()
    candidates: list[CandidateRecord] = []
    feasible_pts: list[tuple[float, float]] = []
    repeat_fronts: list[list[tuple[float, float]]] = []
    ordinal = 0
    batch_no = 0
    n_feasible = 0
    n_infeasible = 0
    n_refused = 0
    n_failed = 0
    termination_reason: Literal["generations", "evaluations", "budget", "cancelled", "aborted"] = "generations"
    abort_detail: str | None = None
    pymoo_ver = ""
    operators: dict = {}
    eval_cap = config.eval_cap
    grid_side = config.grid_check_side if config.grid_check_side is not None else DEFAULT_GRID_MIN_SIDE

    for rep in range(config.repeats):
        if should_cancel and should_cancel():
            termination_reason = "cancelled"
            break
        if ordinal >= eval_cap:
            termination_reason = "evaluations"
            break

        algo, pymoo_ver, operators = _make_nsga2(config.pop_size)
        pymoo_prob = Problem(n_var=2, n_obj=2, n_ieq_constr=1, xl=xl, xu=xu)
        algo.setup(
            pymoo_prob, termination=get_termination("n_gen", config.n_gen), seed=config.seed + rep, verbose=False
        )
        rep_feasible: list[tuple[float, float]] = []

        while algo.has_next():
            if should_cancel and should_cancel():
                termination_reason = "cancelled"
                break
            if ordinal >= eval_cap:
                termination_reason = "evaluations"
                break

            # Adaptive budget check before starting a new batch (§7.3).
            elapsed = clock() - t0
            if ordinal > 0:
                mean_c = elapsed / ordinal
                n_front = len(non_dominated_indices(feasible_pts))
                rem = max(0.0, config.time_budget_s - elapsed)
                grid_side = choose_grid_side(rem, mean_c, config.variance_factor, config.grid_check_side)
                n_grid = grid_side * grid_side if grid_side > 0 else 0
                reserve = adaptive_reserve_s(n_front, n_grid, mean_c, config.variance_factor, n_var=2)
                est_batch = config.pop_size * mean_c
                if elapsed + est_batch + reserve >= config.time_budget_s:
                    termination_reason = "budget"
                    break

            infills = algo.ask()
            if len(infills) == 0:
                break
            # Enforce evaluation ceiling strictly without running a partial tell on fewer points than asked.
            if ordinal + len(infills) > eval_cap and ordinal > 0:
                termination_reason = "evaluations"
                break

            batch_no += 1
            batch_records: list[CandidateRecord] = []
            batch_outcomes: list[str] = []
            F = np.empty((len(infills), 2), dtype=float)
            G = np.empty((len(infills), 1), dtype=float)

            for idx, ind in enumerate(infills):
                t_c = float(ind.X[0])
                er = float(ind.X[1])
                ev = evaluator(feed, problem.fixed, t_c, er)
                cl = problem.classify(ev)
                f_vec, cv = problem.search_values(ev)
                F[idx, 0], F[idx, 1] = f_vec
                G[idx, 0] = cv  # <= 0 feasible, > 0 infeasible (matches Deb's CV exactly)
                ordinal += 1
                rec = CandidateRecord(
                    ordinal=ordinal,
                    batch=batch_no,
                    source="search",
                    temperature_c=t_c,
                    equivalence_ratio=er,
                    evaluation=ev,
                    classified=cl,
                    repeat=rep,
                )
                candidates.append(rec)
                batch_records.append(rec)
                batch_outcomes.append(cl.outcome)
                if cl.outcome == "ok":
                    n_feasible += 1
                    pt = rec.obj_min
                    if pt is not None:
                        feasible_pts.append(pt)
                        rep_feasible.append(pt)
                elif cl.outcome == "infeasible":
                    n_infeasible += 1
                elif cl.outcome == "refused":
                    n_refused += 1
                else:
                    n_failed += 1

            infills.set("F", F, "G", G, "CV", G)
            algo.tell(infills=infills)

            elapsed = clock() - t0
            mean_c = elapsed / ordinal if ordinal else 0.0
            front_sz = len(non_dominated_indices(feasible_pts))
            if on_batch is not None:
                on_batch(batch_no, batch_records, elapsed, mean_c, front_sz)

            reason = abort_reason(batch_outcomes, n_failed, ordinal)
            if reason is not None:
                termination_reason = "aborted"
                abort_detail = reason
                break

        if rep_feasible:
            f_idx = non_dominated_indices(rep_feasible)
            repeat_fronts.append([rep_feasible[i] for i in f_idx])
        else:
            repeat_fronts.append([])

        if termination_reason in ("budget", "cancelled", "aborted", "evaluations"):
            break

    elapsed_total = clock() - t0
    mean_eval = elapsed_total / ordinal if ordinal else 0.0
    if config.grid_check_side is None and ordinal > 0:
        rem = max(0.0, config.time_budget_s - elapsed_total)
        grid_side = choose_grid_side(rem, mean_eval, config.variance_factor, None)

    return SearchResult(
        candidates=candidates,
        termination_reason=termination_reason,
        abort_detail=abort_detail,
        pymoo_version=pymoo_ver,
        operators=operators,
        elapsed_s=elapsed_total,
        mean_eval_s=mean_eval,
        batches_completed=batch_no,
        grid_side_planned=grid_side,
        n_feasible=n_feasible,
        n_infeasible=n_infeasible,
        n_refused=n_refused,
        n_failed=n_failed,
        repeat_fronts=repeat_fronts,
    )


def evaluate_grid(
    feed: StudyFeed,
    problem: G1Problem,
    n_t: int,
    n_er: int,
    *,
    start_ordinal: int = 0,
    start_batch: int = 0,
    block_size: int = 40,
    evaluator: Callable[[StudyFeed, object, float, float], Evaluation] = evaluate,
    should_cancel: Callable[[], bool] | None = None,
    time_deadline: float | None = None,
    on_batch: Callable[[int, list[CandidateRecord]], None] | None = None,
    clock: Callable[[], float] = time.monotonic,
) -> tuple[list[CandidateRecord], bool, str | None]:
    """Uniform 2D grid evaluation within ``problem.bounds`` in blocks (MSD §11.4).

    Returns ``(records, completed, abort_or_stop_reason)``.
    """
    if n_t <= 0 or n_er <= 0:
        return [], False, "grid check disabled"
    t_lo, t_hi = problem.bounds["temperature_c"]
    er_lo, er_hi = problem.bounds["equivalence_ratio"]
    ts = np.linspace(t_lo, t_hi, n_t)
    ers = np.linspace(er_lo, er_hi, n_er)
    points = [(float(t), float(er)) for t in ts for er in ers]

    records: list[CandidateRecord] = []
    ordinal = start_ordinal
    batch = start_batch
    total_failed = 0
    total_eval = 0

    for i in range(0, len(points), block_size):
        if should_cancel and should_cancel():
            return records, False, "cancelled"
        if time_deadline is not None and clock() >= time_deadline:
            return records, False, "budget"
        batch += 1
        chunk = points[i : i + block_size]
        batch_recs: list[CandidateRecord] = []
        batch_outcomes: list[str] = []
        for t_c, er in chunk:
            ev = evaluator(feed, problem.fixed, t_c, er)
            cl = problem.classify(ev)
            ordinal += 1
            total_eval += 1
            if cl.outcome == "failed":
                total_failed += 1
            rec = CandidateRecord(
                ordinal=ordinal,
                batch=batch,
                source="grid",
                temperature_c=t_c,
                equivalence_ratio=er,
                evaluation=ev,
                classified=cl,
            )
            records.append(rec)
            batch_recs.append(rec)
            batch_outcomes.append(cl.outcome)
        if on_batch is not None:
            on_batch(batch, batch_recs)
        reason = abort_reason(batch_outcomes, total_failed, total_eval)
        if reason is not None:
            return records, False, f"aborted: {reason}"
    return records, True, None


def run_analytic_nsga2(
    problem_name: Literal["zdt1", "zdt2"],
    pop_size: int = DEFAULT_POP_SIZE,
    n_gen: int = DEFAULT_N_GEN,
    seed: int = DEFAULT_SEED,
) -> dict:
    """Run the exact same pymoo NSGA-II ask-and-tell wrapper on ZDT1 or ZDT2 and score with Q7(b) (§16 item 5)."""
    from pymoo.problems import get_problem
    from pymoo.termination import get_termination

    prob = get_problem(problem_name)
    algo, pymoo_ver, operators = _make_nsga2(pop_size)
    algo.setup(prob, termination=get_termination("n_gen", n_gen), seed=seed, verbose=False)
    archive: list[tuple[float, float]] = []
    while algo.has_next():
        infills = algo.ask()
        if len(infills) == 0:
            break
        F = prob.evaluate(infills.get("X"))
        infills.set("F", F)
        for row in F:
            archive.append((float(row[0]), float(row[1])))
        algo.tell(infills=infills)
    front_idx = non_dominated_indices(archive)
    front = [archive[i] for i in front_idx]
    pf = prob.pareto_front()
    ref = [(float(row[0]), float(row[1])) for row in pf]
    score = scaled_igd(front, ref)
    return {
        "problem": problem_name,
        "pymoo_version": pymoo_ver,
        "operators": operators,
        "pop_size": pop_size,
        "n_gen": n_gen,
        "seed": seed,
        **score,
    }
