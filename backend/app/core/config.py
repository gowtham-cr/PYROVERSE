"""Application settings, read from environment variables (see .env.example).

Environments:
  development  local Docker stack (default)
  test         automated tests
  production   deployed backend; unsafe defaults are rejected at startup
"""

import os
import subprocess
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOCAL_DB_DEFAULT = "postgresql+psycopg://pyroverse:pyroverse@localhost:5432/pyroverse"

# The documented location is the repository root, but the API, worker, migrations and scripts all run from
# backend/. A bare ".env" would only look in the working directory and silently fall back to the local
# database. A .env in the working directory still wins; real environment variables win over both.
ENV_FILES = (Path(__file__).resolve().parents[3] / ".env", ".env")


class Settings(BaseSettings):
    # hide_input_in_errors: validation errors must never echo DATABASE_URL or REDIS_URL,
    # which contain passwords in deployed environments.
    model_config = SettingsConfigDict(env_file=ENV_FILES, extra="ignore", hide_input_in_errors=True)

    environment: Literal["development", "test", "production"] = "development"
    database_url: str = LOCAL_DB_DEFAULT
    redis_url: str = "redis://localhost:6379/0"
    api_cors_origins: str = "http://localhost:5173"

    # Supabase's transaction pooler (port 6543) does not support prepared
    # statements, which psycopg uses automatically. Set this to true when
    # DATABASE_URL points at the transaction pooler.
    db_disable_prepared_statements: bool = False
    db_connect_timeout_s: int = 5

    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_format: Literal["json", "console"] = "console"

    job_timeout_s: int = 1800

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.api_cors_origins.split(",") if o.strip()]

    @model_validator(mode="after")
    def _production_safety(self) -> "Settings":
        if self.environment == "production":
            problems = []
            if self.database_url == LOCAL_DB_DEFAULT:
                problems.append("DATABASE_URL is the local development default")
            if any(o == "*" for o in self.cors_origins):
                problems.append("API_CORS_ORIGINS must list explicit origins, not '*'")
            if any("localhost" in o for o in self.cors_origins):
                problems.append("API_CORS_ORIGINS contains localhost")
            if problems:
                raise ValueError("Unsafe production configuration: " + "; ".join(problems))
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()


@lru_cache
def code_version() -> str:
    """Git commit of the running code, stored with every run for reproducibility."""
    env = os.environ.get("PYROVERSE_GIT_SHA")
    if env and env != "unknown":
        return env
    # Render builds the image without our GIT_SHA argument but provides the commit at run time.
    if commit := os.environ.get("RENDER_GIT_COMMIT"):
        return commit[:7]
    try:
        out = subprocess.run(
            # "-dirty" marks uncommitted changes, so a run never claims a commit it did not run.
            ["git", "describe", "--always", "--dirty", "--abbrev=7"],
            capture_output=True,
            text=True,
            timeout=2,
            check=True,
        )
        return out.stdout.strip() or "unknown"
    except (OSError, subprocess.SubprocessError):
        return "unknown"
