import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";
import { CommandPolicy, type PolicyLevel } from "./command-policy.js";

export interface CommandResult {
  success: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  policyLevel: PolicyLevel;
  blocked: boolean;
  durationMs: number;
}

export class CommandTool {
  private readonly cwd: string;
  private readonly logsDir: string;
  private readonly policy: CommandPolicy;

  constructor(cwd: string, logsDir: string) {
    this.cwd = path.resolve(cwd);
    this.logsDir = logsDir;
    this.policy = new CommandPolicy();
  }

  async execute(command: string, args: string[], options?: { timeoutMs?: number }): Promise<CommandResult> {
    const timeoutMs = options?.timeoutMs ?? 30_000;
    const level = this.policy.evaluate(command, args);
    const startedAt = Date.now();

    const logEntry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      command,
      args,
      policyLevel: level,
      cwd: this.cwd,
    };

    // Blocked
    if (level === "forbidden") {
      const result: CommandResult = {
        success: false,
        stdout: "",
        stderr: `[BLOCKED] "${command} ${args.join(" ")}" forbidden by security policy`,
        exitCode: null,
        policyLevel: level,
        blocked: true,
        durationMs: Date.now() - startedAt,
      };
      await this.writeLog(logEntry, result);
      console.warn(`🚫 [CommandTool] BLOCKED: ${command} ${args.join(" ")}`);
      return result;
    }

    console.log(`⚙️  [CommandTool] exec (${level}): ${command} ${args.join(" ")}`);

    return new Promise((resolve) => {
      let stdout = "";
      let stderr = "";

      const proc = spawn(command, args, {
        cwd: this.cwd,
        shell: false, // ← защита от инъекций
        timeout: timeoutMs,
        env: { ...process.env, FORCE_COLOR: "0" },
      });

      proc.stdout.on("data", (d: Buffer) => {
        stdout += d.toString();
      });
      proc.stderr.on("data", (d: Buffer) => {
        stderr += d.toString();
      });

      const finalize = async (exitCode: number | null, error?: string) => {
        const result: CommandResult = {
          success: exitCode === 0 && !error,
          stdout: stdout.trim(),
          stderr: (error ?? stderr).trim(),
          exitCode,
          policyLevel: level,
          blocked: false,
          durationMs: Date.now() - startedAt,
        };
        await this.writeLog(logEntry, result);
        resolve(result);
      };

      proc.on("close", (code) => finalize(code));
      proc.on("error", (err) => finalize(null, err.message));
    });
  }

  /** Проверка синтаксиса JS через node --check */
  async checkJsSyntax(filePath: string): Promise<CommandResult> {
    return this.execute("node", ["--check", filePath]);
  }

  /** Проверка TS через npx tsc --noEmit */
  async checkTsSyntax(filePath: string): Promise<CommandResult> {
    return this.execute("npx", ["tsc", "--noEmit", "--pretty", filePath]);
  }

  private async writeLog(entry: Record<string, unknown>, result: CommandResult): Promise<void> {
    await fs.mkdir(this.logsDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const logFile = path.join(this.logsDir, `cmd-${ts}.log`);
    const content = JSON.stringify({ ...entry, result }, null, 2);
    await fs.writeFile(logFile, content, "utf-8");
  }
}
