FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN python3 -m venv /opt/menucase-venv \
    && /opt/menucase-venv/bin/pip install --no-cache-dir -r requirements.txt
COPY . .
RUN node build.mjs && chmod +x /app/start-bothost.sh
ENV PORT=3000 HOST=0.0.0.0 MENUCASE_DATA_DIR=/app/data MENUCASE_STORAGE_DIR=/app/data/objects
EXPOSE 3000
CMD ["/bin/sh", "/app/start-bothost.sh"]
