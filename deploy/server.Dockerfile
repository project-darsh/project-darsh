# The worker makes print files with the same drawing code as the editor.
FROM node:22-trixie-slim AS print
WORKDIR /app
RUN npm install --global pnpm@10.28.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages packages
RUN pnpm install --frozen-lockfile --prod --filter @darsh/print...

FROM python:3.13-slim-trixie
RUN pip install --no-cache-dir uv
RUN apt-get update && apt-get install -y --no-install-recommends gdal-bin libgdal36 && rm -rf /var/lib/apt/lists/*
COPY --from=print /usr/local/bin/node /usr/local/bin/node
COPY --from=print /app /print
WORKDIR /app
ENV UV_PROJECT_ENVIRONMENT=/venv PATH=/venv/bin:$PATH PYTHONUNBUFFERED=1 DARSH_FILES=/files DARSH_PRINT=/print/packages/print
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --frozen --no-dev
COPY server .
RUN DARSH_DEBUG=1 python manage.py collectstatic --noinput \
  && useradd --system darsh && mkdir /files && chown darsh /files
USER darsh
VOLUME /files
CMD ["gunicorn", "darsh.wsgi", "--bind=0.0.0.0:8000", "--workers=3", "--threads=4", "--timeout=60"]
