import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import { WorkspaceTool } from "../tools/workspace-tool";

/**
 * Результат выполнения git-команды
 */
export interface GitResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
}

/**
 * Информация о коммите
 */
export interface GitCommitInfo {
  hash: string;
  message: string;
  date: string;
  author: string;
}

/**
 * GitTool - обёртка над git для управления историей изменений проекта
 *
 * Основные возможности:
 * - Автоматическая инициализация репозитория
 * - Автокоммит после успешных этапов (new/refine)
 * - Просмотр diff изменений
 * - Откат последнего коммита (rollback)
 * - Логирование всех операций
 */
export class GitTool {
  private readonly workspace: WorkspaceTool;
  private readonly logsDir: string;
  private initialized: boolean = false;

  constructor(workspace: WorkspaceTool, logsDir: string) {
    this.workspace = workspace;
    this.logsDir = logsDir;
  }

  /**
   * Инициализировать git репозиторий в workspace
   * Если уже инициализирован - пропускает
   */
  async init(): Promise<GitResult> {
    try {
      // Проверяем, есть ли уже .git директория
      const gitDir = path.join(this.workspace.getWorkspacePath(), ".git");
      try {
        await fs.access(gitDir);
        console.log("ℹ️ [GitTool] Репозиторий уже инициализирован");
        this.initialized = true;
        return {
          success: true,
          stdout: "Repository already initialized",
          stderr: "",
          exitCode: 0,
        };
      } catch {
        // .git не существует, продолжаем инициализацию
      }

      // Создаём .gitignore перед инициализацией, чтобы сразу игнорировать лишнее
      await this.createGitIgnore();

      // Выполняем git init
      const result = await this.executeGitCommand("init");

      if (result.success) {
        this.initialized = true;

        // Настраиваем базовые параметры git (имя и email для коммитов)
        await this.executeGitCommand('config user.name "AI Agent"');
        await this.executeGitCommand('config user.email "ai-agent@hermes.local"');

        console.log("✅ [GitTool] Репозиторий инициализирован");
      }

      return result;
    } catch (error) {
      const err = error as Error;
      return {
        success: false,
        stdout: "",
        stderr: err.message,
        exitCode: null,
      };
    }
  }

  /**
   * Добавить файлы в staging area
   * @param files - список файлов (по умолчанию все изменения ".")
   */
  async add(files?: string[]): Promise<GitResult> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    const filesArg = files && files.length > 0 ? files.join(" ") : ".";
    return this.executeGitCommand(`add ${filesArg}`);
  }

  /**
   * Создать коммит с сообщением
   * Автоматически добавляет все изменения перед коммитом
   * @param message - сообщение коммита
   */
  async commit(message: string): Promise<GitResult> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    // Сначала добавляем все изменения в staging
    await this.add();

    // Экранируем кавычки в сообщении для безопасности
    const escapedMessage = message.replace(/"/g, '\\"');
    return this.executeGitCommand(`commit -m "${escapedMessage}"`);
  }

  /**
   * Показать diff текущих незакоммиченных изменений
   */
  async diff(): Promise<GitResult> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    return this.executeGitCommand("diff HEAD");
  }

  /**
   * Получить историю коммитов
   * @param count - количество последних коммитов (по умолчанию 10)
   */
  async log(count: number = 10): Promise<GitResult & { commits?: GitCommitInfo[] }> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    // Формат вывода: hash|message|date|author
    const format = "%H|%s|%ad|%an";
    const result = await this.executeGitCommand(`log --format="${format}" -n ${count}`);

    // Парсим результат в структурированный вид
    let commits: GitCommitInfo[] = [];
    if (result.success && result.stdout.trim()) {
      commits = result.stdout
        .trim()
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => {
          const [hash, message, date, author] = line.split("|");
          return { hash, message, date, author };
        });
    }

    return {
      ...result,
      commits,
    };
  }

  /**
   * Откатить последний коммит (soft reset)
   * Изменения остаются в working directory, можно исправить и перекоммитить
   */
  async rollbackLast(): Promise<GitResult> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    // Получаем информацию о последнем коммите для логирования
    const logResult = await this.log(1);
    if (!logResult.success || !logResult.commits || logResult.commits.length === 0) {
      return {
        success: false,
        stdout: "",
        stderr: "No commits to rollback",
        exitCode: null,
      };
    }

    const lastCommit = logResult.commits[0];
    console.log(`🔄 [GitTool] Откатываю коммит: ${lastCommit.hash.slice(0, 7)} - ${lastCommit.message}`);

    // Soft reset - отменяет коммит, но сохраняет изменения в файлах
    return this.executeGitCommand("reset --soft HEAD~1");
  }

  /**
   * Получить краткий статус репозитория (изменённые/новые файлы)
   */
  async status(): Promise<GitResult> {
    const guard = this.ensureInitialized();
    if (guard) return guard;

    return this.executeGitCommand("status --short");
  }

  /**
   * Проверить, инициализирован ли git
   */
  isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Выполнить git команду с логированием
   */
  private async executeGitCommand(command: string): Promise<GitResult> {
    return new Promise((resolve) => {
      const fullCommand = `git ${command}`;
      console.log(`⚙️ [GitTool] exec: ${fullCommand}`);

      // Разбиваем команду на части для spawn
      const parts = command.split(" ");
      const gitCmd = parts[0];
      const args = parts.slice(1);

      let stdout = "";
      let stderr = "";

      const proc = spawn("git", args, {
        cwd: this.workspace.getWorkspacePath(),
        timeout: 30000,
        env: { ...process.env },
      });

      proc.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString();
      });

      proc.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      proc.on("close", async (code) => {
        const result: GitResult = {
          success: code === 0,
          stdout: stdout.trim(),
          stderr: stderr.trim(),
          exitCode: code,
        };

        // Логируем результат
        await this.writeLog({
          command: fullCommand,
          timestamp: new Date().toISOString(),
          result,
        });

        if (!result.success) {
          console.error(`❌ [GitTool] Ошибка: ${result.stderr}`);
        }

        resolve(result);
      });

      proc.on("error", async (err) => {
        const result: GitResult = {
          success: false,
          stdout: "",
          stderr: err.message,
          exitCode: null,
        };

        await this.writeLog({
          command: fullCommand,
          timestamp: new Date().toISOString(),
          result,
        });

        console.error(`❌ [GitTool] Ошибка: ${err.message}`);
        resolve(result);
      });
    });
  }

  /**
   * Записать лог операции в файл
   */
  private async writeLog(entry: Record<string, unknown>): Promise<void> {
    try {
      const ts = new Date().toISOString().replace(/[\\/:]/g, "-");
      const logFileName = `git-${ts}.log`;

      // Используем workspace для сохранения лога
      await this.workspace.saveReport(logFileName, JSON.stringify(entry, null, 2));
    } catch (err) {
      // Не критично если лог не записался - продолжаем работу
      console.warn("⚠️ [GitTool] Не удалось записать лог:", err);
    }
  }

  /**
   * Проверка инициализации с возвратом ошибки если не инициализирован
   */
  private ensureInitialized(): GitResult | null {
    if (!this.initialized) {
      return {
        success: false,
        stdout: "",
        stderr: "Git not initialized. Call init() first.",
        exitCode: null,
      };
    }
    return null;
  }

  /**
   * Создать .gitignore если его нет
   */
  private async createGitIgnore(): Promise<void> {
    const gitignorePath = path.join(this.workspace.getWorkspacePath(), ".gitignore");

    try {
      await fs.access(gitignorePath);
      // Уже есть - не трогаем
    } catch {
      const content = `# === СЛУЖЕБНЫЕ ПАПКИ АГЕНТА ===
        .agent/*
        !.agent/manifest.json
        
        node_modules/

        # === СЕКРЕТЫ ===
        .env
        .env.local

        # === ОСИ ===
        .DS_Store
        Thumbs.db

        # === ЛОГИ ===
        *.log
        `;
      await fs.writeFile(gitignorePath, content, "utf-8");
      console.log("📝 [GitTool] Создан .gitignore");
    }
  }
}
