/**
 * Конфигурация для запуска smoke-теста
 */
export interface BrowserTestConfig {
  /** URL для тестирования (если пустой, будет использован localhost) */
  url: string;

  /** Таймаут в миллисекундах (по умолчанию 15000) */
  timeoutMs?: number;

  /** Путь для сохранения скриншота */
  screenshotPath?: string;

  /** Запускать ли браузер в headless режиме (по умолчанию true) */
  headless?: boolean;
}

/**
 * Сообщение из консоли браузера
 */
export interface ConsoleMessage {
  /** Тип сообщения */
  type: "log" | "info" | "warn" | "error" | "debug";

  /** Текст сообщения */
  text: string;

  /** Местоположение в коде (если доступно) */
  location?: {
    url: string;
    lineNumber: number;
    columnNumber: number;
  };
}

/**
 * Ошибка на странице (неперехваченное исключение)
 */
export interface PageError {
  /** Сообщение об ошибке */
  message: string;

  /** Stack trace (если доступен) */
  stack?: string;

  /** Местоположение ошибки */
  location?: {
    url: string;
    lineNumber: number;
    columnNumber: number;
  };
}

/**
 * Неудачный HTTP-запрос
 */
export interface FailedRequest {
  /** URL запроса */
  url: string;

  /** HTTP статус (0 если запрос не дошёл до сервера) */
  status: number;

  /** HTTP метод */
  method: string;

  /** Текст ошибки (например, "net::ERR_FAILED") */
  failureText?: string;
}

/**
 * Информация о скриншоте
 */
export interface ScreenshotInfo {
  /** Путь к файлу скриншота */
  path: string;

  /** Время создания */
  timestamp: string;
}

/**
 * Результат выполнения browser-теста
 */
export interface BrowserTestResult {
  /** Успешно ли завершился тест */
  success: boolean;

  /** Все сообщения из консоли */
  consoleMessages: ConsoleMessage[];

  /** Ошибки страницы (uncaught exceptions) */
  pageErrors: PageError[];

  /** Неудачные HTTP-запросы */
  failedRequests: FailedRequest[];

  /** Скриншоты */
  screenshots: ScreenshotInfo[];

  /** Время выполнения в миллисекундах */
  durationMs: number;

  /** Сообщение об ошибке (если тест провалился) */
  error?: string;
}

/**
 * Отчёт о smoke-тесте (человекочитаемый формат)
 */
export interface SmokeTestReport {
  /** Прошёл ли тест */
  passed: boolean;

  /** Общее количество ошибок */
  totalErrors: number;

  /** Критические ошибки */
  criticalErrors: string[];

  /** Предупреждения */
  warnings: string[];

  /** Краткое резюме */
  summary: string;

  /** Детальный результат */
  details: BrowserTestResult;
}
