import fs from "fs/promises";
import path from "path";

export class FileSystemTool {
  private baseDir = "./generated-code";
  private sessionFolder?: string;

  constructor(sessionFolder?: string) {
    this.sessionFolder = sessionFolder;
  }

  private getTargetDir(): string {
    return this.sessionFolder ? path.join(this.baseDir, this.sessionFolder) : this.baseDir;
  }

  async ensureDirectory() {
    await fs.mkdir(this.getTargetDir(), { recursive: true });
  }

  async saveCode(filename: string, code: string) {
    await this.ensureDirectory();
    const filepath = path.join(this.getTargetDir(), filename);

    // Создаем папку для файла, если она вложена (например img/logo.png)
    await fs.mkdir(path.dirname(filepath), { recursive: true });

    await fs.writeFile(filepath, code, "utf-8");
    return filepath;
  }

  async saveProjectFiles(files: { name: string; content: string }[], folderName: string) {
    this.sessionFolder = folderName;
    await this.ensureDirectory();

    for (const file of files) {
      const filepath = path.join(this.getTargetDir(), file.name);
      await fs.mkdir(path.dirname(filepath), { recursive: true }); // <-- Важно!
      await fs.writeFile(filepath, file.content, "utf-8");
      console.log(`💾 Создан файл: ${filepath}`);
    }
    return path.join(this.baseDir, folderName);
  }

  async getProjectContext(): Promise<string> {
    const targetDir = this.getTargetDir();
    try {
      const files = await fs.readdir(targetDir, { recursive: true }); // Читаем рекурсивно
      let context = "";

      for (const file of files) {
        const fullPath = path.join(targetDir, file as string);
        const stat = await fs.stat(fullPath);
        if (stat.isFile() && !file.toString().startsWith("temp-") && !file.toString().endsWith(".md")) {
          const content = await fs.readFile(fullPath, "utf-8");
          context += `\n--- ФАЙЛ: ${file} ---\n${content}\n`;
        }
      }
      return context || "Папка проекта пока пуста.";
    } catch (e) {
      return "Папка проекта еще не создана.";
    }
  }

  extractCodeFromMarkdown(text: string): string {
    const match = text.match(/```(?:typescript|javascript|html|css)?\n([\s\S]*?)```/);
    return match ? match[1].trim() : text.trim();
  }

  generateFilename(prefix: string, ext: string = "ts") {
    return `${prefix}-${Date.now()}.${ext}`;
  }
}
