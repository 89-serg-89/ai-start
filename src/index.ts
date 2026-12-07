import { getSystemConfig } from "./config.js";
import { ProjectManager } from "./core/project-manager.js";

async function main() {
  const config = getSystemConfig();
  const manager = new ProjectManager(config, false);

  const requirements =
    "Создай приложение 'Генератор цитат'. Должна быть кнопка 'Новая цитата', которая меняет текст на странице. Сделай темную тему (как в калькуляторе) и добавь счетчик просмотренных цитат (как в кликере).";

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
