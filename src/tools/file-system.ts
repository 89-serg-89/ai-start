import fs from "fs/promises";
import path from "path";

export class FileSystemTool {
  private baseDir = "./generated-code";

  async ensureDirectory() {
    await fs.mkdir(this.baseDir, { recursive: true });
  }

  async saveCode(filename: string, code: string) {
    await this.ensureDirectory();
    const filepath = path.join(this.baseDir, filename);
    await fs.writeFile(filepath, code, "utf-8");
    return filepath;
  }

  extractCodeFromMarkdown(text: string): string {
    const match = text.match(/```(?:typescript|javascript)?\n([\s\S]*?)```/);
    return match ? match[1].trim() : text.trim();
  }

  generateFilename(prefix: string, ext: string = "ts") {
    return `${prefix}-${Date.now()}.${ext}`;
  }

  async saveProjectFiles(files: { name: string; content: string }[], baseFolder: string) {
    await this.ensureDirectory();
    const projectPath = path.join(this.baseDir, baseFolder);
    await fs.mkdir(projectPath, { recursive: true });

    for (const file of files) {
      const filepath = path.join(projectPath, file.name);
      await fs.writeFile(filepath, file.content, "utf-8");
      console.log(`💾 Создан файл: ${filepath}`);
    }
    return projectPath;
  }
}
