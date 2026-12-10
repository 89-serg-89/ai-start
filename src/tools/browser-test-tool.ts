import { chromium, type Browser, type Page } from "playwright";
import fs from "fs/promises";
import path from "path";
import { spawn, type ChildProcess } from "child_process";
import type {
  BrowserTestConfig,
  BrowserTestResult,
  ConsoleMessage,
  PageError,
  FailedRequest,
  ScreenshotInfo,
} from "../types/browser-test-types.js";

/**
 * Инструмент для запуска smoke-тестов в браузере
 *
 * Возможности:
 * - Автоматический запуск локального сервера
 * - Сбор console errors/warnings
 * - Ловля uncaught exceptions
 * - Отслеживание failed requests (CORS, 404, etc)
 * - Создание скриншотов
 * - Логирование результатов
 */
export class BrowserTestTool {
  private readonly workspacePath: string;
  private readonly logsDir: string;
  private serverProcess: ChildProcess | null = null;
  private browser: Browser | null = null;

  constructor(workspacePath: string, logsDir: string) {
    this.workspacePath = path.resolve(workspacePath);
    this.logsDir = logsDir;
  }

  /**
   * Запускает локальный сервер для тестирования
   * Использует npx serve для простоты
   *
   * @returns Номер порта, на котором запущен сервер
   */
  private async startServer(): Promise<number> {
    return new Promise((resolve, reject) => {
      const port = 3000 + Math.floor(Math.random() * 1000);
      console.log(`🌐 [BrowserTestTool] Запуск сервера на порту ${port}...`);

      this.serverProcess = spawn("npx", ["serve", ".", "-l", port.toString(), "-s"], {
        cwd: this.workspacePath,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, FORCE_COLOR: "0" },
      });

      let output = "";
      let resolved = false;

      const tryResolve = () => {
        if (!resolved && output.includes("Accepting connections")) {
          resolved = true;
          clearTimeout(timer);
          resolve(port);
        }
      };

      // Слушаем ОБА потока — serve может писать в любой
      this.serverProcess.stdout?.on("data", (data: Buffer) => {
        output += data.toString();
        tryResolve();
      });

      this.serverProcess.stderr?.on("data", (data: Buffer) => {
        const msg = data.toString();
        output += msg;
        if (msg.includes("EADDRINUSE")) {
          clearTimeout(timer);
          reject(new Error(`Порт ${port} уже занят`));
        }
        tryResolve();
      });

      this.serverProcess.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });

      // Увеличенный таймаут + проверка что процесс ещё жив
      const timer = setTimeout(() => {
        if (!resolved) {
          console.error(`[BrowserTestTool] Server output so far:\n${output}`);
          if (this.serverProcess) {
            this.serverProcess.kill();
          }
          reject(new Error("Таймаут запуска сервера"));
        }
      }, 20000);
    });
  }

  /**
   * Останавливает локальный сервер
   */
  private async stopServer(): Promise<void> {
    if (this.serverProcess) {
      console.log("🛑 [BrowserTestTool] Остановка сервера...");
      this.serverProcess.kill();
      this.serverProcess = null;
      // Даём процессу время на корректное завершение
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  /**
   * Выполняет smoke-тест браузера
   *
   * @param config Конфигурация теста
   * @returns Результат тестирования
   */
  async runSmokeTest(config: BrowserTestConfig): Promise<BrowserTestResult> {
    const startedAt = Date.now();

    // Инициализируем результат
    const result: BrowserTestResult = {
      success: false,
      consoleMessages: [],
      pageErrors: [],
      failedRequests: [],
      screenshots: [],
      durationMs: 0,
    };

    try {
      // Шаг 1: Запускаем сервер
      const port = await this.startServer();
      const url = config.url || `http://localhost:${port}`;

      console.log(`🧪 [BrowserTestTool] Тестируем: ${url}`);

      // Шаг 2: Запускаем браузер (Chromium)
      this.browser = await chromium.launch({
        headless: config.headless ?? true,
        executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined,
        args: ["--no-sandbox", "--disable-setuid-sandbox"], // Часто требуется для Docker/Alpine
      });

      const page = await this.browser.newPage();

      // Шаг 3: Настраиваем сбор console messages
      page.on("console", (msg) => {
        const consoleMsg: ConsoleMessage = {
          type: msg.type() as ConsoleMessage["type"],
          text: msg.text(),
          location: msg.location().url
            ? {
                url: msg.location().url,
                lineNumber: msg.location().lineNumber || 0,
                columnNumber: msg.location().columnNumber || 0,
              }
            : undefined,
        };

        result.consoleMessages.push(consoleMsg);

        // Логируем ошибки в реальном времени
        if (msg.type() === "error") {
          console.warn(`❌ Console error: ${msg.text()}`);
        }
      });

      // Шаг 4: Настраиваем сбор page errors (uncaught exceptions)
      page.on("pageerror", (error) => {
        const pageError: PageError = {
          message: error.message,
          stack: error.stack,
        };

        result.pageErrors.push(pageError);
        console.error(`❌ Page error: ${error.message}`);
      });

      // Шаг 5: Настраиваем сбор failed requests
      page.on("requestfailed", (request) => {
        const failedReq: FailedRequest = {
          url: request.url(),
          status: 0,
          method: request.method(),
          failureText: request.failure()?.errorText,
        };

        result.failedRequests.push(failedReq);
        console.warn(`⚠️ Failed request: ${request.url()} - ${request.failure()?.errorText}`);
      });

      // Шаг 6: Переходим на страницу и ждём загрузки
      const response = await page.goto(url, {
        waitUntil: "networkidle", // Ждём пока все network requests завершатся
        timeout: config.timeoutMs ?? 15000,
      });

      // Шаг 7: Делаем скриншот если указан путь
      if (config.screenshotPath) {
        const screenshotDir = path.dirname(config.screenshotPath);
        await fs.mkdir(screenshotDir, { recursive: true });

        const screenshotBuffer = await page.screenshot({ fullPage: true });
        await fs.writeFile(config.screenshotPath, screenshotBuffer);

        result.screenshots.push({
          path: config.screenshotPath,
          timestamp: new Date().toISOString(),
        });

        console.log(`📸 [BrowserTestTool] Скриншот сохранён: ${config.screenshotPath}`);
      }

      const hasCriticalErrors = result.pageErrors.length > 0 || result.consoleMessages.some((m) => m.type === "error");

      // Шаг 8: Проверяем HTTP статус ответа
      if (response && response.ok() && !hasCriticalErrors) {
        result.success = true;
      } else if (response && !response.ok()) {
        result.error = `HTTP ${response.status()}: ${response.statusText()}`;
      } else {
        result.error = `Runtime errors detected: ${result.pageErrors.length} page errors, ${result.consoleMessages.filter((m) => m.type === "error").length} console errors`;
      }

      // Закрываем страницу
      await page.close();
    } catch (error) {
      result.success = false;
      result.error = error instanceof Error ? error.message : String(error);
      console.error(`❌ [BrowserTestTool] Ошибка теста: ${result.error}`);
    } finally {
      // Чистим ресурсы в любом случае
      if (this.browser) {
        await this.browser.close();
        this.browser = null;
      }
      await this.stopServer();

      result.durationMs = Date.now() - startedAt;
      await this.writeLog(result);
    }

    return result;
  }

  /**
   * Генерирует человекочитаемый отчёт о smoke-тесте
   *
   * @param result Результат теста
   * @returns Форматированный текст отчёта
   */
  generateReport(result: BrowserTestResult): string {
    const lines: string[] = [];

    lines.push("📊 Smoke Test Report");
    lines.push("=".repeat(50));
    lines.push(`Status: ${result.success ? "✅ PASSED" : "❌ FAILED"}`);
    lines.push(`Duration: ${result.durationMs}ms`);
    lines.push("");

    if (result.error) {
      lines.push(`Error: ${result.error}`);
      lines.push("");
    }

    // Console messages - фильтруем по типу
    const errors = result.consoleMessages.filter((m) => m.type === "error");
    const warnings = result.consoleMessages.filter((m) => m.type === "warn");

    if (errors.length > 0) {
      lines.push(`Console Errors (${errors.length}):`);
      errors.forEach((e) => lines.push(`  - ${e.text}`));
      lines.push("");
    }

    if (warnings.length > 0) {
      lines.push(`Console Warnings (${warnings.length}):`);
      warnings.forEach((w) => lines.push(`  - ${w.text}`));
      lines.push("");
    }

    // Page errors (uncaught exceptions)
    if (result.pageErrors.length > 0) {
      lines.push(`Page Errors (${result.pageErrors.length}):`);
      result.pageErrors.forEach((e) => {
        lines.push(`  - ${e.message}`);
        if (e.stack) {
          // Показываем только первую строку stack trace
          lines.push(`    Stack: ${e.stack.split("\n")[0]}`);
        }
      });
      lines.push("");
    }

    // Failed requests
    if (result.failedRequests.length > 0) {
      lines.push(`Failed Requests (${result.failedRequests.length}):`);
      result.failedRequests.forEach((r) => {
        lines.push(`  - ${r.method} ${r.url}`);
        if (r.failureText) {
          lines.push(`    Reason: ${r.failureText}`);
        }
      });
      lines.push("");
    }

    // Screenshots
    if (result.screenshots.length > 0) {
      lines.push(`Screenshots (${result.screenshots.length}):`);
      result.screenshots.forEach((s) => {
        lines.push(`  - ${s.path}`);
      });
      lines.push("");
    }

    return lines.join("\n");
  }

  /**
   * Сохраняет результат теста в лог-файл
   */
  private async writeLog(result: BrowserTestResult): Promise<void> {
    await fs.mkdir(this.logsDir, { recursive: true });

    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const logFile = path.join(this.logsDir, `smoke-${ts}.log`);

    const content = JSON.stringify(result, null, 2);
    await fs.writeFile(logFile, content, "utf-8");
  }
}
