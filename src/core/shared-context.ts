export class SharedContext {
  private files: Map<string, string> = new Map();
  private metadata: Map<string, any> = new Map();

  /**
   * Добавить файл в контекст
   */
  addFile(name: string, content: string): void {
    this.files.set(name, content);
  }

  /**
   * Получить содержимое файла
   */
  getFile(name: string): string | undefined {
    return this.files.get(name);
  }

  /**
   * Проверить существование файла
   */
  hasFile(name: string): boolean {
    return this.files.has(name);
  }

  /**
   * Получить все файлы в читаемом формате для промпта
   */
  getAllFilesContext(): string {
    if (this.files.size === 0) {
      return "Проект пока пуст. Это первый файл.";
    }

    const entries = Array.from(this.files.entries());
    return entries
      .map(([name, content]) => {
        // Показываем только первые 50 строк для экономии токенов
        const lines = content.split("\n");
        const preview =
          lines.length > 50 ? lines.slice(0, 50).join("\n") + "\n... (еще " + (lines.length - 50) + " строк)" : content;

        return `--- ФАЙЛ: ${name} ---\n${preview}`;
      })
      .join("\n\n");
  }

  /**
   * Получить список имен файлов
   */
  getFileNames(): string[] {
    return Array.from(this.files.keys());
  }

  /**
   * Добавить метаданные (например, ID элементов из HTML)
   */
  setMetadata(key: string, value: any): void {
    this.metadata.set(key, value);
  }

  /**
   * Получить метаданные
   */
  getMetadata(key: string): any {
    return this.metadata.get(key);
  }

  /**
   * Очистить контекст
   */
  clear(): void {
    this.files.clear();
    this.metadata.clear();
  }
}
