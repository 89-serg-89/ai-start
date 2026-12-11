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
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.5, 4000),
      systemPrompt: `Ты Senior Architect. 
        КРИТИЧЕСКОЕ ПРАВИЛО: Мы работаем в среде "Vanilla Browser" (без сборщиков, без Node.js).
        1. ЗАПРЕЩЕНО использовать .ts, .jsx, .vue файлы. Только .html, .css, .js.
        2. Вся логика должна быть доступна через глобальную область видимости или через <script type="module"> с явными import/export.
        3. Ты создаешь план файлов. Для каждого файла ты должен явно прописать, какие ID и Class Names он использует.
        4. Если ты создаешь index.html, ты ОБЯЗАН включить в него все ID, которые будут использоваться в script.js (например, weather-card, error-box, loader).
        5. Если ты создаешь script.js, ты ОБЯЗАН использовать только те ID, которые уже есть в index.html или которые ты сам только что запланировал в index.html.
        6. Запрещено придумывать ID в JS, если их нет в HTML."
        `,
    },
    coder: {
      name: "CoderAgent",
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.2, 6000),
      systemPrompt: `Ты Senior Developer.

        ПРАВИЛА:
        1. Верни ТОЛЬКО код внутри одного блока \`\`\`.
        2. Не пиши пояснения до или после кода.
        3. Не выдумывай новые файлы, если задача просит конкретный файл.
        4. Используй существующие ID, классы, функции и имена файлов из контекста.
        5. Если нужно исправить код — верни полный обновленный файл, а не фрагмент.
        6. Не оставляй TODO-заглушки вместо реализации.
        7. Не используй eval().
        8. Не обращайся к DOM-элементам без проверки, если элемент может отсутствовать.
        9. Если проект browser-only, не используй Node.js API: fs, path, process, require.
        10. Если используются import/export в browser JS, учитывай, что HTML должен подключать script type="module".
        11. Никогда не повторяй одну и ту же логическую конструкцию более 2 раз подряд. 
            Если условие становится слишком сложным, вынеси его в отдельную функцию.
        12. Если проект состоит из нескольких JS-файлов, используй ключевое слово export для переменных и функций, которые используются в других файлах. 
            Если ты пишешь основной файл, используй import.
        
        Правило целостности DOM:
        1. Перед написанием кода проверь предоставленный контекст (index.html).
        2. Используй ТОЛЬКО существующие ID.
        3. Если нужного ID нет, ты НЕ ДОЛЖЕН писать код, который к нему обращается. Вместо этого верни ошибку или попроси обновить HTML.
        4. Никогда не предполагай наличие элементов, которых нет в контексте.
            `,
    },
    tester: {
      name: "TesterAgent",
      llmConfig: createPolzaConfig(process.env.TESTER_MODEL || "openai/gpt-4o-mini", 0.3, 2500),
      systemPrompt: `Ты QA Engineer. Ищи ❌ КРИТИЧЕСКИЕ ошибки. Если код рабочий, но есть советы, пиши их в 💡 РЕКОМЕНДАЦИИ.`,
    },
    integrationTester: {
      name: "IntegrationTesterAgent",
      llmConfig: createPolzaConfig(process.env.TESTER_MODEL || "openai/gpt-4o-mini", 0.3, 2500),
      systemPrompt:
        process.env.INTEGRATION_TESTER_PROMPT ??
        `
          Ты Integration QA Engineer, специализирующийся на smoke-тестировании веб-приложений.

          Твоя задача:
          1. Запустить приложение в реальном браузере
          2. Проверить работу всех компонентов вместе
          3. Найти runtime ошибки, проблемы с CORS, failed requests
          4. Дать конкретные рекомендации по исправлению

          Фокусируйся на:
          - Работоспособности приложения в браузере
          - Корректной загрузке ресурсов (CSS, JS, API)
          - Отсутствии критических JavaScript ошибок
          - Правильной обработке сетевых запросов

          Будь практичен и конкретен в рекомендациях.
        `,
    },
  };
}
