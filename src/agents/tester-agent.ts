import { BaseAgent } from "../core/agent.js";
import { AgentResult } from "../types/index.js";
import { FileSystemTool } from "../tools/file-system.js";
import fs from "fs/promises";
import path from "path";

export class TesterAgent extends BaseAgent {
  private fs: FileSystemTool;

  constructor(llm: any, systemPrompt: string, fsTool: FileSystemTool) {
    super("TesterAgent", llm, systemPrompt);
    this.fs = fsTool;
  }

  async execute(filepath: string): Promise<AgentResult> {
    try {
      const code = await fs.readFile(filepath, "utf-8");
      const ext = path.extname(filepath).toLowerCase();

      let specificPrompt = "";
      if (ext === ".html")
        specificPrompt = "Ты HTML Validator. Проверь разметку на наличие незакрытых тегов. НЕ требуй TypeScript.";
      else if (ext === ".css") specificPrompt = "Ты CSS Linter. Ищи синтаксические ошибки.";
      else if (ext === ".js" || ext === ".ts")
        specificPrompt = "Ты JS/TS Expert. Ищи ❌ КРИТИЧЕСКИЕ ошибки (синтаксис, undefined variables).";
      else if (ext === ".md") specificPrompt = "Проверь Markdown на корректность форматирования.";
      else specificPrompt = "Проверь код на синтаксические ошибки.";

      const prompt = `${specificPrompt}
      
      Проанализируй этот код (${path.basename(filepath)}):
      \`\`\`
      ${code}
      \`\`\``;

      const report = await this.llm.chat([{ role: "user", content: prompt }]);

      const reportFile = this.fs.generateFilename("report", "md");
      await this.fs.saveCode(reportFile, report);

      const hasCriticalErrors = report.includes("❌ КРИТИЧЕСКИЕ") && (ext === ".js" || ext === ".ts");

      return { success: true, data: { report, reportFile, hasCriticalErrors } };
    } catch (e) {
      return { success: false, error: String(e) };
    }
  }
}
