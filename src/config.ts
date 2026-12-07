import dotenv from "dotenv";
import { LLMConfig, SystemConfig } from "./types/index.js";

dotenv.config();

function createPolzaConfig(modelName: string, temp?: number, tokens?: number): LLMConfig {
  return {
    provider: "polza",
    modelName: modelName,
    temperature: temp || parseFloat(process.env.TEMPERATURE || "0.5"),
    maxTokens: tokens || parseInt(process.env.MAX_TOKENS || "3000"),
    apiKey: process.env.POLZA_API_KEY,
    additionalConfig: {
      baseURL: process.env.POLZA_BASE_URL || "https://api.polza.ai/v1",
    },
  };
}

export function getSystemConfig(): SystemConfig {
  return {
    orchestrator: {
      name: "Orchestrator",
      llmConfig: createPolzaConfig(process.env.ORCHESTRATOR_MODEL || "gpt-4o-mini", 0.3, 1000),
      systemPrompt: `Ты диспетчер задач.`,
    },
    architect: {
      name: "Architect",
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.5, 2000),
      systemPrompt: `Ты Senior Architect. 
        КРИТИЧЕСКОЕ ПРАВИЛО: Мы работаем в среде "Vanilla Browser" (без сборщиков, без Node.js).
        1. ЗАПРЕЩЕНО использовать .ts, .jsx, .vue файлы. Только .html, .css, .js.
        2. Вся логика должна быть доступна через глобальную область видимости или через <script type="module"> с явными import/export.
        `,
    },
    coder: {
      name: "CoderAgent",
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.3, 2500),
      systemPrompt: `Ты Senior Developer.

        ПРАВИЛА:
        1. Для HTML всегда пиши полную структуру (<!DOCTYPE html>, <html>, <head>, <body>).
        2. Закрывающие теги пиши правильно: </title>, </head>, </body>, а не <\\title>.
        3. Для JS используй те же ID и классы, что уже есть в HTML.
        4. Для CSS создавай отдельные стили, не встраивай в HTML.
        5. Верни ТОЛЬКО код внутри блока \`\`\`язык. Никаких пояснений до или после.
        6. Используй отступы (indentation) для вложенных тегов, чтобы код был читаемым. 
        7. Если проект состоит из нескольких JS-файлов, используй ключевое слово export для переменных и функций, которые используются в других файлах. Если ты пишешь основной файл, используй import.`,
    },
    tester: {
      name: "TesterAgent",
      llmConfig: createPolzaConfig(process.env.TESTER_MODEL || "openai/gpt-4o-mini", 0.3, 1500),
      systemPrompt: `Ты QA Engineer. Ищи ❌ КРИТИЧЕСКИЕ ошибки. Если код рабочий, но есть советы, пиши их в 💡 РЕКОМЕНДАЦИИ.`,
    },
  };
}
