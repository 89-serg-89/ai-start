export interface Message {
  role: "user" | "assistant" | "system";
  content: string;
}

export type AgentResult<T = any> =
  | {
      success: true;
      data: T;
      error?: undefined;
    }
  | {
      success: false;
      data?: undefined;
      error: string;
    };

export type FileTaskType =
  | "html"
  | "css"
  | "javascript"
  | "typescript"
  | "json"
  | "markdown"
  | "config"
  | "test"
  | "other";

export type ProjectTaskType =
  | "website"
  | "spa"
  | "todo-list"
  | "calculator"
  | "news-feed"
  | "quote-generator"
  | "api-client"
  | "node-cli"
  | "library"
  | "general";

export type RuntimeKind = "browser" | "node" | "mixed";

export type ModuleSystem = "none" | "esm" | "commonjs";

export interface ProjectConstraints {
  runtime: RuntimeKind;
  moduleSystem: ModuleSystem;
  allowBinaryFiles: boolean;
  allowExternalDependencies: boolean;
}

export interface ProjectFile {
  name: string;
  description: string;

  /**
   * Тип конкретного файла.
   * Architect обязан вернуть его сам.
   */
  taskType: FileTaskType;

  /**
   * От каких файлов зависит этот файл.
   * Например script.js зависит от index.html.
   */
  dependsOn?: string[];

  /**
   * Приоритет генерации.
   * Чем меньше число, тем раньше файл.
   */
  priority?: number;
}

export interface ProjectPlan {
  projectName: string;

  /**
   * Тип проекта.
   * Больше не определяем его эвристикой в ProjectManager.
   */
  taskType: ProjectTaskType;

  summary?: string;

  constraints: ProjectConstraints;

  files: ProjectFile[];

  /**
   * Задел под будущего агента, который умеет запускать команды.
   * Пока НЕ исполняем автоматически.
   */
  suggestedCommands?: PlannedCommand[];
}

export interface PlannedCommand {
  command: string;
  args?: string[];
  reason?: string;
  requiresApproval?: boolean;
}

export interface DevelopFileInput {
  file: ProjectFile;
  plan: ProjectPlan;
  requirements: string;
}

export interface FileTestReport {
  passed: boolean;
  hasCriticalErrors: boolean;
  criticalErrors: string[];
  warnings: string[];
  recommendations: string[];
  report: string;
  reportFile?: string;
}

export interface FileResult {
  success: boolean;
  fileName?: string;
  path?: string;
  content?: string;
  attempts?: number;
  testReport?: FileTestReport;
  lessons?: string[];
  error?: string;
}

export interface ProjectResult {
  success: boolean;
  path?: string;
  manifestPath?: string;
  createdFiles?: string[];
  failedFiles?: string[];
  error?: string;
}

export type WorkspaceFileStatus = "planned" | "in_progress" | "created" | "failed" | "skipped";

export interface ManifestFileEntry {
  name: string;
  description: string;
  taskType: FileTaskType;
  dependsOn: string[];
  status: WorkspaceFileStatus;
  attempts: number;
  sha256?: string;
  updatedAt?: string;
  error?: string;
  lastReportFile?: string;
}

export interface WorkspaceManifest {
  schemaVersion: 1;

  projectName: string;
  projectSlug: string;
  taskType: ProjectTaskType;

  requirements: string;
  summary?: string;

  workspacePath: string;
  createdAt: string;
  updatedAt: string;

  constraints: ProjectConstraints;

  files: Record<string, ManifestFileEntry>;

  suggestedCommands: PlannedCommand[];

  stats: {
    plannedFiles: number;
    createdFiles: number;
    failedFiles: number;
    totalAttempts: number;
  };

  /**
   * Задел под git.
   * Пока просто храним состояние.
   */
  git: {
    enabled: boolean;
    initialized: boolean;
    branch?: string;
    lastCommit?: string;
  };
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
  orchestrator: AgentConfig;
  architect: AgentConfig;
  coder: AgentConfig;
  tester: AgentConfig;
  integrationTester?: AgentConfig;
}
