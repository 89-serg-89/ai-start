FROM node:24-alpine

# 1. Устанавливаем системные зависимости
RUN apk add --no-cache \
    git python3 make g++ \
    chromium nss freetype harfbuzz ca-certificates ttf-freefont \
    libx11 libxcomposite libxdamage libxrandr libxext libxtst \
    libxcb libxi libxkbcommon dbus-libs alsa-lib pango cairo

WORKDIR /app

# 2. Копируем манифесты зависимостей
COPY package*.json ./

# 3. Устанавливаем зависимости
RUN npm ci

# Устанавливаем браузеры Playwright
RUN npx playwright install chromium

# 4. Копируем исходный код агента
COPY . .

# 5. Подготовка рабочих директорий
# WorkspaceTool пишет в ./workspace
RUN mkdir -p /app/workspace && \
    chown -R node:node /app

# 6. Безопасность: работаем не под root
USER node

ENV PLAYWRIGHT_BROWSERS_PATH=/home/node/.cache/ms-playwright

# 7. Точка входа. 
# Эта команда выполнится всегда. Аргументы из docker-compose добавятся в конец.
ENTRYPOINT ["npx", "tsx", "src/index.ts"]

# 8. Дефолтные аргументы (если в compose не указаны)
# В твоем index.ts пустой запуск = демо-режим
CMD []