FROM python:3.14-slim

RUN groupadd --system --gid 1001 audioscratch \
  && useradd --system --uid 1001 --gid audioscratch --no-create-home --shell /usr/sbin/nologin audioscratch

# Install gosu for entrypoint user-switching and signal handling.
RUN apt-get update \
  && apt-get install -y --no-install-recommends gosu \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PYTHONPATH=/app:/app/packages
ENV PYTHONUNBUFFERED=1

COPY services/api-py/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY services/api-py/app /app/app
COPY packages /app/packages
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

RUN chown -R audioscratch:audioscratch /app

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
