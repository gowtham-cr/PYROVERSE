from typing import Literal

from pydantic import BaseModel

ComponentState = Literal["ok", "unavailable"]


class ComponentStatus(BaseModel):
    status: ComponentState
    detail: str | None = None


class HealthOut(BaseModel):
    status: Literal["ok", "degraded"]
    api_version: str
    sim_version: str
    code_version: str
    environment: str
    components: dict[str, ComponentStatus]
