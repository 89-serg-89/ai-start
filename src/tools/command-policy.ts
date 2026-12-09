export type PolicyLevel = "safe" | "review" | "forbidden";

export interface CommandPolicyConfig {
  safeCommands: string[];
  forbiddenPatterns: RegExp[];
  reviewCommands: string[];
}

const DEFAULT_CONFIG: CommandPolicyConfig = {
  safeCommands: ["node", "npx", "npm", "cat", "ls", "echo", "head", "tail"],
  forbiddenPatterns: [
    /\brm\s+(-[a-zA-Z]*f|.*-rf)\b/,
    /\bsudo\b/,
    /\bchmod\s+777\b/,
    /\bcurl\b/,
    /\bwget\b/,
    /\bdd\s+/,
    /\bmkfs\b/,
    /:\(\)\s*\{/, // fork bomb
    /\beval\s*\(/, // eval в shell
    /\$\(/, // command substitution
    /`[^`]*`/, // backtick execution
  ],
  reviewCommands: ["git", "mkdir", "cp", "mv"],
};

export class CommandPolicy {
  private config: CommandPolicyConfig;

  constructor(custom?: Partial<CommandPolicyConfig>) {
    this.config = {
      safeCommands: [...DEFAULT_CONFIG.safeCommands, ...(custom?.safeCommands ?? [])],
      forbiddenPatterns: [...DEFAULT_CONFIG.forbiddenPatterns, ...(custom?.forbiddenPatterns ?? [])],
      reviewCommands: [...DEFAULT_CONFIG.reviewCommands, ...(custom?.reviewCommands ?? [])],
    };
  }

  evaluate(command: string, args: string[]): PolicyLevel {
    const fullCmd = `${command} ${args.join(" ")}`;

    // 1. Forbidden patterns (regex)
    for (const pattern of this.config.forbiddenPatterns) {
      if (pattern.test(fullCmd)) return "forbidden";
    }

    // 2. Safe commands (по базовому имени)
    const baseCmd = command.split("/").pop() ?? command;
    if (this.config.safeCommands.includes(baseCmd)) return "safe";

    // 3. Review commands
    if (this.config.reviewCommands.includes(baseCmd)) return "review";

    // 4. Fail-closed: всё неизвестное запрещено
    return "forbidden";
  }
}
