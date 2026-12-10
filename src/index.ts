import { getSystemConfig } from "./config.js";
import { ProjectManager } from "./core/project-manager.js";

const USAGE = `
Мини Hermes Agent — AI-агенты для кодинга

Использование:
  npm start -- new "<требования>"         Создать новый проект
  npm start -- new "<требования>" --verbose
  npm start -- refine <папка> "<правки>"  Доработать существующий (в разработке)

Примеры:
  npm start -- new "Сделай новостную ленту с API jsonplaceholder.typicode.com/posts"
  npm start -- new "Калькулятор с тёмной темой"
  npm start -- refine ./workspace/news-feed "Добавь пагинацию по 10 постов"

Без аргументов — запускается демо-задача (новостная лента).
`;

const DEMO_REQUIREMENTS =
  "Сделай приложение 'новостей', которое получает данные через бесплатный API " +
  "'https://jsonplaceholder.typicode.com/posts' и отображает в современном виде";

interface CliArgs {
  mode: "new" | "refine" | "help";
  requirements: string;
  projectDir?: string;
  verbose: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args = argv.filter((a) => a !== "--verbose");
  const verbose = argv.includes("--verbose");
  const [mode, ...rest] = args;

  if (!mode || mode === "help" || mode === "--help" || mode === "-h") {
    // без аргументов — демо, как раньше
    if (!mode) return { mode: "new", requirements: DEMO_REQUIREMENTS, verbose };
    return { mode: "help", requirements: "", verbose };
  }

  if (mode === "new") {
    const requirements = rest.join(" ").trim();
    if (!requirements) {
      console.error('❌ Не указаны требования. Пример: npm start -- new "Сделай калькулятор"');
      process.exit(1);
    }
    return { mode: "new", requirements, verbose };
  }

  if (mode === "refine") {
    const [projectDir, ...changeParts] = rest;
    const changeRequest = changeParts.join(" ").trim();
    if (!projectDir || !changeRequest) {
      console.error('❌ Формат: npm start -- refine <папка> "<правки>"');
      process.exit(1);
    }
    return { mode: "refine", requirements: changeRequest, projectDir, verbose };
  }

  console.error(`❌ Неизвестный режим: ${mode}`);
  console.log(USAGE);
  process.exit(1);
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));

  if (cli.mode === "help") {
    console.log(USAGE);
    return;
  }

  const config = getSystemConfig();
  const manager = new ProjectManager(config, cli.verbose);

  console.log("🚀 Запуск AI-агентов...\n");
  const startTime = Date.now();

  let result;

  if (cli.mode === "refine") {
    // Заглушка до реализации refineProject — честная, а не молчаливая
    if (typeof (manager as any).refineProject !== "function") {
      console.error("❌ Режим refine ещё не реализован. Следующий шаг разработки :)");
      console.error(`   Папка: ${cli.projectDir}`);
      console.error(`   Правки: ${cli.requirements}`);
      process.exit(1);
    }
    result = await (manager as any).refineProject(cli.projectDir, cli.requirements);
  } else {
    result = await manager.startProject(cli.requirements);
  }

  const duration = ((Date.now() - startTime) / 1000).toFixed(2);

  if (result.success) {
    console.log(`\n✅ Готово! Папка проекта: ${result.path}`);
    if (result.manifestPath) console.log(`🧾 Manifest: ${result.manifestPath}`);
    console.log(`⏱️ Время выполнения: ${duration} сек`);
    process.exit(0);
  } else {
    console.log("❌ Ошибка:", result.error);
    if (result.failedFiles?.length) {
      console.log("   Проваленные файлы:", result.failedFiles.join(", "));
    }
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
