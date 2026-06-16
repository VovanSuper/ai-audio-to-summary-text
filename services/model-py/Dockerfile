FROM python:3.14-slim

RUN groupadd --system --gid 1001 audioscratch \
  && useradd --system --uid 1001 --gid audioscratch --no-create-home --shell /usr/sbin/nologin audioscratch

WORKDIR /app

COPY services/model-py/model_sidecar model_sidecar

RUN chown -R audioscratch:audioscratch /app
USER audioscratch

CMD ["python", "-m", "model_sidecar", "--serve"]
