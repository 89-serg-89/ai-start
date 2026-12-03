import { getSystemConfig } from "./config.js";
import { ProjectManager } from "./core/project-manager.js";

async function main() {
  const config = getSystemConfig();
  const manager = new ProjectManager(config);

  const requirements = "Сделай сайт-визитку с заголовком 'AI Team' и кнопкой.";

  const result = await manager.startProject(requirements);

  if (result.success) {
    // Теперь TS знает, что у result есть поле path
    console.log(`\n✅ Готово! Папка проекта: ${(result as any).path}`);
  } else {
    console.log("❌ Ошибка:", result.error);
  }
}

main().catch(console.error);
