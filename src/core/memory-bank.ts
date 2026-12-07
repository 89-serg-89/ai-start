import fs from "fs/promises";
import path from "path";

export interface MemoryEntry {
  id: string;
  taskType: string; // например, "calculator", "todo-list"
  success: boolean;
  lessons: string[]; // Чему научились
  bestStructure: string[]; // Лучшие имена файлов
  timestamp: number;
}

export class MemoryBank {
  private memoryPath: string;
  private memories: MemoryEntry[] = [];

  constructor(memoryPath: string = "./memory.json") {
    this.memoryPath = memoryPath;
  }

  async load(): Promise<void> {
    try {
      const data = await fs.readFile(this.memoryPath, "utf-8");
      this.memories = JSON.parse(data);
      console.log(`🧠 [MemoryBank] Загружено ${this.memories.length} уроков.`);
    } catch {
      console.log("🧠 [MemoryBank] Память пуста. Начинаем с чистого листа.");
      this.memories = [];
    }
  }

  async save(entry: MemoryEntry): Promise<void> {
    // Ищем, есть ли уже запись с таким же типом задачи
    const existingIndex = this.memories.findIndex((m) => m.taskType === entry.taskType);

    if (existingIndex !== -1) {
      // Если запись есть, обновляем её (например, подтверждаем, что структура все еще актуальна)
      console.log(`🔄 [MemoryBank] Обновление существующего урока: "${entry.taskType}"`);

      // Можно добавить логику "голосования": если снова успех, повышаем уверенность
      this.memories[existingIndex].timestamp = entry.timestamp;
      // Если в прошлый раз были ошибки, а сейчас нет — очищаем lessons
      if (entry.success && this.memories[existingIndex].lessons.length > 0) {
        this.memories[existingIndex].lessons = [];
      }
    } else {
      // Если такой задачи еще не было, добавляем новую
      console.log(`💾 [MemoryBank] Сохранен новый урок: "${entry.taskType}"`);
      this.memories.push(entry);
    }

    await fs.writeFile(this.memoryPath, JSON.stringify(this.memories, null, 2));
  }

  /**
   * Получаем подсказки для Architect'а на основе прошлого опыта
   */
  getInsights(taskDescription: string): string {
    if (this.memories.length === 0) return "";

    // Простой поиск по ключевым словам (можно улучшить через векторный поиск)
    const relevantMemories = this.memories.filter(
      (m) =>
        taskDescription.toLowerCase().includes(m.taskType.toLowerCase()) ||
        m.lessons.some((l) => taskDescription.toLowerCase().includes(l.toLowerCase())),
    );

    if (relevantMemories.length === 0) return "";

    let insights = "\n📚 ИЗ ПРОШЛОГО ОПЫТА:\n";
    relevantMemories.forEach((m) => {
      insights += `- Тип задачи: ${m.taskType}\n`;
      insights += `  Лучшая структура: ${m.bestStructure.join(", ")}\n`;
      insights += `  Ошибки, которых нужно избегать: ${m.lessons.join("; ")}\n`;
    });

    return insights;
  }

  /**
   * Получает инсайты из похожих задач (Кросс-обучение)
   */
  getCrossInsights(taskDescription: string): string {
    if (this.memories.length === 0) return "";

    const lowerTask = taskDescription.toLowerCase();
    // Определяем "теги" текущей задачи
    const tags: string[] = [];
    if (lowerTask.includes("темн")) tags.push("dark-theme");
    if (lowerTask.includes("кнопк") || lowerTask.includes("клик")) tags.push("interactive");
    if (lowerTask.includes("истори")) tags.push("history-list");
    if (lowerTask.includes("ввод") || lowerTask.includes("калькулятор")) tags.push("input-handling");

    let insights = "\n🔗 ПОХОЖИЙ ОПЫТ ИЗ ДРУГИХ ЗАДАЧ:\n";
    let found = false;

    this.memories.forEach((m) => {
      // Если задача была успешной и у нее есть общие черты
      if (m.success && m.bestStructure.length > 0) {
        // Простая эвристика: если в прошлой задаче были файлы, полезные сейчас
        if (tags.some((tag) => m.taskType.includes(tag) || m.lessons.some((l) => l.includes(tag)))) {
          insights += `- В задаче "${m.taskType}" хорошо сработала структура: ${m.bestStructure.join(", ")}\n`;
          if (m.lessons.length > 0) {
            insights += `  Важно учесть: ${m.lessons.join("; ")}\n`;
          }
          found = true;
        }
      }
    });

    return found ? insights : "";
  }
}
