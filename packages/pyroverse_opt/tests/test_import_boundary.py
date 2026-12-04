"""MSD optimization.md §12 and §16 item 9: pyroverse_opt has no web, database or ML imports."""

import ast
from pathlib import Path

FORBIDDEN = {
    "fastapi",
    "starlette",
    "pydantic",
    "sqlalchemy",
    "alembic",
    "psycopg",
    "redis",
    "rq",
    "sklearn",
    "xgboost",
    "torch",
    "shap",
    "pyroverse_ml",
    "app",
}

SRC = Path(__file__).resolve().parents[1] / "src" / "pyroverse_opt"


def _top_level_imports(path: Path) -> set[str]:
    tree = ast.parse(path.read_text(encoding="utf-8"))
    names: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            names.add(node.module.split(".")[0])
    return names


def test_no_forbidden_imports():
    files = list(SRC.rglob("*.py"))
    assert files, "no source files found"
    violations = {
        str(f.relative_to(SRC)): sorted(_top_level_imports(f) & FORBIDDEN)
        for f in files
        if _top_level_imports(f) & FORBIDDEN
    }
    assert not violations, f"forbidden imports in pyroverse_opt: {violations}"
