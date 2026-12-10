import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import type {
  ManifestFileEntry,
  ProjectPlan,
  WorkspaceFileStatus,
  WorkspaceManifest,
  RefinementEntry,
} from "../types/index.js";

export class WorkspaceTool {
  private readonly rootDir: string;
  private readonly workspaceDir: string;
  private readonly agentDir: string;
  private readonly reportsDir: string;
  private readonly logsDir: string;
  private readonly tmpDir: string;
  private readonly manifestPath: string;
  private readonly backupsDir: string;

  constructor(rootDir: string, projectSlug: string) {
    this.rootDir = path.resolve(rootDir);
    this.workspaceDir = path.join(this.rootDir, projectSlug);
    this.agentDir = path.join(this.workspaceDir, ".agent");
    this.reportsDir = path.join(this.agentDir, "reports");
    this.logsDir = path.join(this.agentDir, "logs");
    this.tmpDir = path.join(this.agentDir, "tmp");
    this.manifestPath = path.join(this.agentDir, "manifest.json");
    this.backupsDir = path.join(this.agentDir, "backups");
  }

  getWorkspacePath(): string {
    return this.workspaceDir;
  }

  getManifestPath(): string {
    return this.manifestPath;
  }

  async ensure(): Promise<void> {
    await fs.mkdir(this.workspaceDir, { recursive: true });
    await fs.mkdir(this.agentDir, { recursive: true });
    await fs.mkdir(this.reportsDir, { recursive: true });
    await fs.mkdir(this.logsDir, { recursive: true });
    await fs.mkdir(this.tmpDir, { recursive: true });
    await fs.mkdir(this.backupsDir, { recursive: true });
  }

  async initManifest(
    plan: ProjectPlan,
    requirements: string,
    mode: "fresh" | "resume" = "fresh",
  ): Promise<WorkspaceManifest> {
    await this.ensure();

    const existing = await this.readManifest();

    if (existing && mode === "resume") {
      // Режим продолжения (будущий refine): только ДОБАВЛЯЕМ новые файлы из плана,
      // существующие записи не трогаем.
      let changed = false;
      for (const file of plan.files) {
        const safeName = this.normalizeRelativePath(file.name);
        if (!existing.files[safeName]) {
          existing.files[safeName] = {
            name: safeName,
            description: file.description,
            taskType: file.taskType,
            dependsOn: file.dependsOn ?? [],
            status: "planned",
            attempts: 0,
          };
          changed = true;
        }
      }
      if (changed) await this.writeManifest(existing);
      return existing;
    }

    if (existing && mode === "fresh") {
      await this.cleanForFreshRun();
    }

    const now = new Date().toISOString();

    const files: Record<string, ManifestFileEntry> = {};

    for (const file of plan.files) {
      const safeName = this.normalizeRelativePath(file.name);

      files[safeName] = {
        name: safeName,
        description: file.description,
        taskType: file.taskType,
        dependsOn: file.dependsOn ?? [],
        status: "planned",
        attempts: 0,
      };
    }

    const manifest: WorkspaceManifest = {
      schemaVersion: 1,

      projectName: plan.projectName,
      projectSlug: path.basename(this.workspaceDir),
      taskType: plan.taskType,

      requirements,
      summary: plan.summary,

      workspacePath: this.workspaceDir,
      createdAt: now,
      updatedAt: now,

      constraints: plan.constraints,

      files,

      suggestedCommands: plan.suggestedCommands ?? [],

      stats: {
        plannedFiles: plan.files.length,
        createdFiles: 0,
        failedFiles: 0,
        totalAttempts: 0,
      },

      git: {
        enabled: false,
        initialized: false,
      },
    };

    await this.writeManifest(manifest);
    await this.saveJsonReport("architect-plan.json", plan);

    return manifest;
  }

  async readManifest(): Promise<WorkspaceManifest | null> {
    try {
      const raw = await fs.readFile(this.manifestPath, "utf-8");
      return JSON.parse(raw) as WorkspaceManifest;
    } catch {
      return null;
    }
  }

  async writeManifest(manifest: WorkspaceManifest): Promise<void> {
    await this.ensure();

    manifest.updatedAt = new Date().toISOString();

    const entries = Object.values(manifest.files);

    manifest.stats = {
      plannedFiles: entries.length,
      createdFiles: entries.filter((f) => f.status === "created" || f.status === "modified").length,
      failedFiles: entries.filter((f) => f.status === "failed").length,
      totalAttempts: entries.reduce((sum, f) => sum + f.attempts, 0),
    };

    await fs.writeFile(this.manifestPath, JSON.stringify(manifest, null, 2), "utf-8");
  }

  async updateFile(fileName: string, patch: Partial<ManifestFileEntry>): Promise<void> {
    const manifest = await this.requireManifest();
    const safeName = this.normalizeRelativePath(fileName);

    const current = manifest.files[safeName];

    if (!current) {
      throw new Error(`Файл ${safeName} отсутствует в manifest.json`);
    }

    manifest.files[safeName] = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    await this.writeManifest(manifest);
  }

  async markFileStatus(
    fileName: string,
    status: WorkspaceFileStatus,
    extra?: Partial<ManifestFileEntry>,
  ): Promise<void> {
    await this.updateFile(fileName, {
      status,
      ...extra,
    });
  }

  async saveCode(fileName: string, code: string): Promise<string> {
    await this.ensure();

    const filePath = this.resolveInsideWorkspace(fileName);

    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, code, "utf-8");

    const sha256 = this.sha256(code);

    const manifest = await this.readManifest();
    const currentStatus = manifest?.files[this.normalizeRelativePath(fileName)]?.status;

    await this.updateFile(fileName, {
      sha256,
      status: currentStatus === "modified" ? "modified" : "created",
      error: undefined,
    });

    return filePath;
  }

  async readCode(fileName: string): Promise<string> {
    const filePath = this.resolveInsideWorkspace(fileName);
    return fs.readFile(filePath, "utf-8");
  }

  async saveReport(fileName: string, content: string): Promise<string> {
    await this.ensure();

    const safeFileName = fileName.replace(/[^\w.-]/g, "_");
    const reportPath = path.join(this.reportsDir, safeFileName);

    await fs.writeFile(reportPath, content, "utf-8");

    return reportPath;
  }

  async saveJsonReport(fileName: string, data: unknown): Promise<string> {
    return this.saveReport(fileName, JSON.stringify(data, null, 2));
  }

  async getProjectContext(options?: { maxCharsPerFile?: number; exclude?: string[] }): Promise<string> {
    const maxCharsPerFile = options?.maxCharsPerFile ?? 6000;
    const exclude = new Set(options?.exclude ?? []);

    const files = await this.listProjectFiles();

    if (files.length === 0) {
      return "Проект пока пуст.";
    }

    const chunks: string[] = [];

    for (const file of files) {
      if (exclude.has(file)) continue;

      const content = await this.readCode(file);

      const preview =
        content.length > maxCharsPerFile
          ? content.slice(0, maxCharsPerFile) +
            `\n... файл обрезан для экономии контекста, всего символов: ${content.length}`
          : content;

      chunks.push(`--- ФАЙЛ: ${file} ---\n${preview}`);
    }

    return chunks.join("\n\n");
  }

  async listProjectFiles(): Promise<string[]> {
    await this.ensure();

    const result: string[] = [];

    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relativePath = path.relative(this.workspaceDir, fullPath).replace(/\\/g, "/");

        if (relativePath.startsWith(".env")) continue;
        if (relativePath.startsWith(".agent")) continue;
        if (relativePath.startsWith(".git")) continue;
        if (relativePath.includes("node_modules")) continue;

        if (entry.isDirectory()) {
          await walk(fullPath);
        } else if (entry.isFile()) {
          result.push(relativePath);
        }
      }
    };

    await walk(this.workspaceDir);

    return result.sort();
  }

  resolveInsideWorkspace(fileName: string): string {
    const safeName = this.normalizeRelativePath(fileName);
    const fullPath = path.resolve(this.workspaceDir, safeName);

    const relative = path.relative(this.workspaceDir, fullPath);

    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error(`Небезопасный путь файла: ${fileName}`);
    }

    if (relative.startsWith(".agent") || relative.startsWith(".git")) {
      throw new Error(`Нельзя писать служебный файл как проектный: ${fileName}`);
    }

    return fullPath;
  }

  normalizeRelativePath(fileName: string): string {
    const normalized = fileName.replace(/\\/g, "/").trim();

    if (!normalized) {
      throw new Error("Пустое имя файла");
    }

    if (path.isAbsolute(normalized)) {
      throw new Error(`Абсолютные пути запрещены: ${fileName}`);
    }

    if (normalized.includes("..")) {
      throw new Error(`Path traversal запрещен: ${fileName}`);
    }

    return normalized;
  }

  extractCodeFromMarkdown(text: string): string {
    const match = text.match(/```(?:typescript|javascript|html|css|json|md|markdown)?\s*\n([\s\S]*?)```/i);
    return match ? match[1].trim() : text.trim();
  }

  /**
   * Полная очистка workspace перед новой генерацией (mode === "fresh").
   * Удаляет все проектные файлы и служебные директории.
   * Сохраняет только .git (если есть) и node_modules (если есть).
   */
  async cleanForFreshRun(): Promise<void> {
    await this.ensure();

    const entries = await fs.readdir(this.workspaceDir, { withFileTypes: true });

    for (const entry of entries) {
      // Не трогаем git и node_modules
      if (entry.name === ".git" || entry.name === "node_modules") continue;

      const fullPath = path.join(this.workspaceDir, entry.name);

      if (entry.isDirectory()) {
        await fs.rm(fullPath, { recursive: true, force: true });
      } else {
        await fs.unlink(fullPath);
      }
    }

    // Пересоздаём чистую структуру .agent
    await this.ensure();

    console.log("🧹 [Workspace] Fresh run: workspace очищен от предыдущих файлов");
  }

  /**
   * Бэкап файла перед изменением.
   * Возвращает путь бэкапа ОТНОСИТЕЛЬНО workspace (для манифеста) или null, если файла нет.
   */
  async backupFile(fileName: string, refinementId: string): Promise<string | null> {
    const safeName = this.normalizeRelativePath(fileName);
    const sourcePath = this.resolveInsideWorkspace(safeName);

    try {
      await fs.access(sourcePath);
    } catch {
      return null; // новый файл — бэкапить нечего
    }

    const relBackup = path.join(".agent", "backups", refinementId, safeName).replace(/\\/g, "/");
    const backupPath = path.join(this.workspaceDir, relBackup);

    await fs.mkdir(path.dirname(backupPath), { recursive: true });
    await fs.copyFile(sourcePath, backupPath);

    return relBackup;
  }

  /** Восстановление файла из бэкапа (относительный путь из манифеста) */
  async restoreFromBackup(relativeBackupPath: string, fileName: string): Promise<void> {
    const normalized = this.normalizeRelativePath(relativeBackupPath);
    if (!normalized.startsWith(".agent/backups/")) {
      throw new Error(`restoreFromBackup: путь не из backups: ${relativeBackupPath}`);
    }
    const backupPath = path.join(this.workspaceDir, normalized);
    const targetPath = this.resolveInsideWorkspace(fileName);

    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.copyFile(backupPath, targetPath);
  }

  /** Удалить файл, созданный в рамках неудачной доработки (при откате) */
  async deleteProjectFile(fileName: string): Promise<void> {
    const filePath = this.resolveInsideWorkspace(fileName);
    await fs.rm(filePath, { force: true });
  }

  /** Запись истории правок в манифест */
  async appendRefinement(entry: RefinementEntry): Promise<void> {
    const manifest = await this.requireManifest();
    manifest.refinements = [...(manifest.refinements ?? []), entry];
    await this.writeManifest(manifest);
  }

  private async requireManifest(): Promise<WorkspaceManifest> {
    const manifest = await this.readManifest();

    if (!manifest) {
      throw new Error(`manifest.json не найден: ${this.manifestPath}`);
    }

    return manifest;
  }

  private sha256(content: string): string {
    return crypto.createHash("sha256").update(content, "utf-8").digest("hex");
  }
}
