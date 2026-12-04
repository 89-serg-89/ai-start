import fs from "fs/promises";
import path from "path";

export class FileSystemTool {
  private baseDir = "./generated-code";
  private sessionFolder?: string;
  private readonly reportsDir = ".ai-reports";

  constructor(sessionFolder?: string) {
    this.sessionFolder = sessionFolder;
  }

  private getTargetDir(): string {
    return this.sessionFolder ? path.join(this.baseDir, this.sessionFolder) : this.baseDir;
  }

  async ensureDirectory() {
    const target = this.getTargetDir();
    await fs.mkdir(target, { recursive: true });
    // Создаем папку отчетов внутри сессии
    await fs.mkdir(path.join(target, this.reportsDir), { recursive: true });
  }

  async saveCode(filename: string, code: string) {
    await this.ensureDirectory();
    const filepath = path.join(this.getTargetDir(), filename);
    await fs.mkdir(path.dirname(filepath), { recursive: true });
    await fs.writeFile(filepath, code, "utf-8");
    return filepath;
  }

  // Сохраняем отчет строго в папку .ai-reports внутри сессии
  async saveReport(filename: string, content: string) {
    await this.ensureDirectory();
    const reportPath = path.join(this.getTargetDir(), this.reportsDir, filename);
    await fs.writeFile(reportPath, content, "utf-8");
    return reportPath;
  }

  async saveProjectFiles(files: { name: string; content: string }[], folderName: string) {
    this.sessionFolder = folderName;
    await this.ensureDirectory();

    for (const file of files) {
      const filepath = path.join(this.getTargetDir(), file.name);
      await fs.mkdir(path.dirname(filepath), { recursive: true });
      await fs.writeFile(filepath, file.content, "utf-8");

      // Чистим временный файл этого же имени, если он остался от тестов
      const tempFile = path.join(this.getTargetDir(), `temp-${file.name}`);
      try {
        await fs.unlink(tempFile);
      } catch {}

      console.log(`💾 Создан файл: ${filepath}`);
    }
    return path.join(this.baseDir, folderName);
  }

  // Читаем контекст, игнорируя папку отчетов и мусор
  async getProjectContext(): Promise<string> {
    const targetDir = this.getTargetDir();
    try {
      const files = await fs.readdir(targetDir, { recursive: true });
      let context = "";

      for (const file of files) {
        const fileName = file.toString();
        // Игнорируем папку отчетов и временные файлы
        if (fileName.includes(this.reportsDir) || fileName.startsWith("temp-")) continue;

        const fullPath = path.join(targetDir, fileName);
        const stat = await fs.stat(fullPath);

        if (stat.isFile()) {
          const content = await fs.readFile(fullPath, "utf-8");
          context += `\n--- ФАЙЛ: ${fileName} ---\n${content}\n`;
        }
      }
      return context || "Папка проекта пока пуста.";
    } catch (e) {
      return "Папка проекта еще не создана.";
    }
  }

  extractCodeFromMarkdown(text: string): string {
    // Улучшенная регулярка для захвата кода
    const match = text.match(/```(?:typescript|javascript|html|css|json)?\n([\s\S]*?)```/);
    return match ? match[1].trim() : text.trim();
  }

  generateFilename(prefix: string, ext: string = "ts") {
    return `${prefix}-${Date.now()}.${ext}`;
  }
}
