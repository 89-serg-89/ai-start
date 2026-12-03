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
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.7, 2000),
      systemPrompt: `Ты Senior Software Architect. Составляй ТЗ в формате JSON: {"projectName": "...", "files": [...]}. Не пиши лишний текст.`,
    },
    coder: {
      name: "CoderAgent",
      llmConfig: createPolzaConfig(process.env.CODER_MODEL || "meta-llama/llama-3.1-70b-instruct", 0.3, 2500),
      systemPrompt: `Ты Senior TypeScript Developer. Пиши чистый код внутри блока \`\`\`typescript.`,
    },
    tester: {
      name: "TesterAgent",
      llmConfig: createPolzaConfig(process.env.TESTER_MODEL || "openai/gpt-4o-mini", 0.3, 1500),
      systemPrompt: `Ты QA Engineer. Ищи ❌ КРИТИЧЕСКИЕ ошибки. Если код рабочий, но есть советы, пиши их в 💡 РЕКОМЕНДАЦИИ.`,
    },
  };
}
