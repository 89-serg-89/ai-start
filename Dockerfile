FROM node:24-alpine

# 1. Устанавливаем системные зависимости
# git - для будущего GitTool
# python3, make, g++ - на случай, если npm install внутри агента потребует сборки нативных модулей
RUN apk add --no-cache git python3 make g++

WORKDIR /app

# 2. Копируем манифесты зависимостей
COPY package*.json ./

# 3. Устанавливаем зависимости
# ВАЖНО: npm ci без --production, так как tsx (раннер TS) лежит в devDependencies
RUN npm ci

# 4. Копируем исходный код агента
COPY src ./src
COPY tsconfig.json ./

# 5. Подготовка рабочих директорий
# WorkspaceTool пишет в ./workspace
RUN mkdir -p /app/workspace && \
    chown -R node:node /app

# 6. Безопасность: работаем не под root
USER node

# 7. Точка входа. 
# Эта команда выполнится всегда. Аргументы из docker-compose добавятся в конец.
ENTRYPOINT ["npx", "tsx", "src/index.ts"]

# 8. Дефолтные аргументы (если в compose не указаны)
# В твоем index.ts пустой запуск = демо-режим
CMD []