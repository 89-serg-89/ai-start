export interface Message {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface AgentResult {
  success: boolean;
  data?: any;
  error?: string;
}

export interface FileResult {
  success: boolean;
  content?: string;
  error?: string;
}

export interface Task {
  id: string;
  description: string;
}

export interface LLMConfig {
  provider: string;
  modelName: string;
  temperature: number;
  maxTokens: number;
  apiKey?: string;
  additionalConfig?: Record<string, any>;
}

export interface AgentConfig {
  name: string;
  llmConfig: LLMConfig;
  systemPrompt: string;
}

export interface SystemConfig {
  orchestrator: AgentConfig; // Для простых задач
  architect: AgentConfig; // Новый агент
  coder: AgentConfig;
  tester: AgentConfig;
}

export interface ProjectFile {
  name: string;
  description: string;
}

export interface ProjectPlan {
  projectName: string;
  files: ProjectFile[];
}

export interface ProjectResult {
  success: boolean;
  path?: string;
  error?: string;
}
