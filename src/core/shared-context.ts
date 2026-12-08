export class SharedContext {
  private files: Map<string, string> = new Map();
  private metadata: Map<string, any> = new Map();

  addFile(name: string, content: string): void {
    this.files.set(name, content);
  }

  getFile(name: string): string | undefined {
    return this.files.get(name);
  }

  hasFile(name: string): boolean {
    return this.files.has(name);
  }

  getAllFilesContext(maxCharsPerFile = 6000): string {
    if (this.files.size === 0) {
      return "Проект пока пуст. Это первый файл.";
    }

    return Array.from(this.files.entries())
      .map(([name, content]) => {
        const preview =
          content.length > maxCharsPerFile
            ? content.slice(0, maxCharsPerFile) + `\n... файл обрезан, всего символов: ${content.length}`
            : content;

        return `--- ФАЙЛ: ${name} ---\n${preview}`;
      })
      .join("\n\n");
  }

  getFileNames(): string[] {
    return Array.from(this.files.keys());
  }

  setMetadata(key: string, value: any): void {
    this.metadata.set(key, value);
  }

  getMetadata(key: string): any {
    return this.metadata.get(key);
  }

  clear(): void {
    this.files.clear();
    this.metadata.clear();
  }
}
