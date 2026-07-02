FROM python:3.12-slim

RUN groupadd --system --gid 1001 audioscratch \
  && useradd --system --uid 1001 --gid audioscratch --create-home --shell /usr/sbin/nologin audioscratch

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg gosu \
  && rm -rf /var/lib/apt/lists/*

# uv replaces pip for dependency installation without adding another build-stage registry dependency.
RUN python -m pip install --no-cache-dir uv==0.11.22

WORKDIR /app
ENV PYTHONUNBUFFERED=1
ENV UV_CACHE_DIR=/tmp/uv-cache
ENV VIRTUAL_ENV=/opt/venv
ENV PATH="/opt/venv/bin:$PATH"
ENV MPLCONFIGDIR=/tmp/matplotlib

# Keep runtime dependencies in a venv managed by uv.
RUN uv venv /opt/venv
COPY services/model-py/requirements.txt /app/requirements.txt
RUN uv pip install --no-cache -r /app/requirements.txt

COPY services/model-py/model_sidecar model_sidecar
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

RUN chown -R audioscratch:audioscratch /app

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["python", "-m", "model_sidecar", "--serve"]
