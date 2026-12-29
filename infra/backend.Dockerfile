# Backend image for API, worker and (later) report engine. ADR-0003:
# Debian (glibc) base because Cantera ships manylinux_2_28 wheels; RQ needs fork.
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN useradd --create-home --uid 1000 pyroverse
WORKDIR /srv

COPY packages/ packages/
COPY backend/pyproject.toml backend/pyproject.toml
COPY backend/app backend/app
RUN pip install -e "packages/pyroverse_sim[thermo]" -e "packages/pyroverse_ml" -e "packages/pyroverse_opt[optim]" -e "backend"

COPY backend/ backend/
COPY spikes/ spikes/
COPY data/seeds/ data/seeds/
COPY data/validation/ data/validation/

ARG GIT_SHA=unknown
ENV PYROVERSE_GIT_SHA=${GIT_SHA}
# The deployed frontend shares the API's origin, so no other origin is allowed unless one is configured.
ENV API_CORS_ORIGINS=""

WORKDIR /srv/backend
USER pyroverse
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && python scripts/seed.py && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --no-access-log"]
