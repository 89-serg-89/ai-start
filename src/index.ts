import { getSystemConfig } from "./config.js";
import { ProjectManager } from "./core/project-manager.js";

async function main() {
  const config = getSystemConfig();
  const manager = new ProjectManager(config, false);

  const requirements =
    "Напиши игру-кликер. В центре большая кнопка. При клике счетчик увеличивается. Каждые 10 кликов меняется цвет фона страницы на случайный. Добавь кнопку 'Сброс'. Используй ТОЛЬКО .html, .css и .js.";

  console.log("🚀 Запуск AI-агентов...\n");
  const startTime = Date.now();

  const result = await manager.startProject(requirements);

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);

  if (result.success) {
    console.log(`\n✅ Готово! Папка проекта: ${(result as any).path}`);
    console.log(`⏱️ Время выполнения: ${duration} сек`);
  } else {
    console.log("❌ Ошибка:", result.error);
  }
}

main().catch(console.error);
