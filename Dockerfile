FROM node:24-bookworm-slim

# Системные зависимости для сборки нативных модулей
RUN apt-get update && apt-get install -y --no-install-recommends \
    git python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm ci

# Playwright сам установит нужные системные либы и браузер
ENV PLAYWRIGHT_BROWSERS_PATH=/home/node/.cache/ms-playwright
RUN npx playwright install --with-deps chromium

COPY . .

RUN mkdir -p /app/workspace && chown -R node:node /app

USER node

ENTRYPOINT ["npx", "tsx", "src/index.ts"]
CMD []