export type PatternTarget = "title" | "content" | "attachment" | "any";

export interface ClassificationPattern {
  type: "regex" | "contains";
  target: PatternTarget;
  value: string;
  flags?: string;
}

export interface DocumentTypeRule {
  id: string | null;
  key: string;
  name: string;
  priority: number;
  patterns: ClassificationPattern[];
  startsDeadline: boolean;
  closesDeadline: boolean;
}

export interface ClassificationInput {
  title?: string | null;
  content: string;
  attachmentNames: string[];
  isFirstPost?: boolean;
}

export interface ClassificationResult {
  typeId: string | null;
  key: string;
  name: string;
  startsDeadline: boolean;
  closesDeadline: boolean;
  matchedBy: string | null;
  confident: boolean;
}

export const UNKNOWN_TYPE_KEY = "other";

const UNKNOWN: ClassificationResult = {
  typeId: null,
  key: UNKNOWN_TYPE_KEY,
  name: "Иной документ",
  startsDeadline: false,
  closesDeadline: false,
  matchedBy: null,
  confident: false,
};

export class DocumentClassifier {
  private readonly rules: DocumentTypeRule[];

  constructor(rules: DocumentTypeRule[]) {
    this.rules = [...rules].sort((a, b) => a.priority - b.priority);
  }

  classify(input: ClassificationInput): ClassificationResult {
    const haystacks = this.buildHaystacks(input);

    for (const rule of this.rules) {
      for (const pattern of rule.patterns) {
        const matched = this.matchPattern(pattern, haystacks);
        if (matched) {
          return {
            typeId: rule.id,
            key: rule.key,
            name: rule.name,
            startsDeadline: rule.startsDeadline,
            closesDeadline: rule.closesDeadline,
            matchedBy: `${pattern.target}:${pattern.value}`,
            confident: true,
          };
        }
      }
    }

    return { ...UNKNOWN };
  }

  private buildHaystacks(input: ClassificationInput): Record<PatternTarget, string[]> {
    const title = input.isFirstPost ? [input.title ?? ""] : [];
    const content = [input.content ?? ""];
    const attachment = input.attachmentNames;

    return {
      title,
      content,
      attachment,
      any: [...title, ...content, ...attachment],
    };
  }

  private matchPattern(
    pattern: ClassificationPattern,
    haystacks: Record<PatternTarget, string[]>,
  ): boolean {
    const values = haystacks[pattern.target] ?? [];

    for (const raw of values) {
      const value = raw.trim();
      if (!value) continue;

      if (pattern.type === "contains") {
        if (value.toLowerCase().includes(pattern.value.toLowerCase())) return true;
        continue;
      }

      try {
        if (new RegExp(pattern.value, pattern.flags ?? "iu").test(value)) return true;
      } catch {
        continue;
      }
    }

    return false;
  }
}

export const DEFAULT_DOCUMENT_TYPES: Omit<DocumentTypeRule, "id">[] = [
  {
    key: "ruling",
    name: "Постановление",
    priority: 10,
    startsDeadline: false,
    closesDeadline: true,
    patterns: [
      { type: "regex", target: "attachment", value: "постановлени|принятие\\s+к\\s+производству|назначени[ей]\\s+заседания" },
      { type: "regex", target: "content", value: "^\\s*постановлени[ея]\\b" },
    ],
  },
  {
    key: "decision",
    name: "Решение суда",
    priority: 11,
    startsDeadline: false,
    closesDeadline: true,
    patterns: [
      { type: "regex", target: "attachment", value: "решени[ея]|резолютив|приговор|удовлетворит" },
      { type: "regex", target: "content", value: "^\\s*(решени[ея]|резолютивная\\s+часть)\\b" },
    ],
  },
  {
    key: "motion",
    name: "Ходатайство",
    priority: 20,
    startsDeadline: true,
    closesDeadline: false,
    patterns: [
      { type: "regex", target: "any", value: "ходатайств" },
    ],
  },
  {
    key: "complaint",
    name: "Жалоба",
    priority: 21,
    startsDeadline: true,
    closesDeadline: false,
    patterns: [{ type: "regex", target: "any", value: "жалоб" }],
  },
  {
    key: "claim",
    name: "Исковое заявление",
    priority: 30,
    startsDeadline: true,
    closesDeadline: false,
    patterns: [
      { type: "regex", target: "title", value: "исков|уголовное\\s+дело" },
      { type: "regex", target: "content", value: "исково[ег]\\s+заявлени" },
    ],
  },
  {
    key: "statement",
    name: "Заявление",
    priority: 40,
    startsDeadline: true,
    closesDeadline: false,
    patterns: [{ type: "regex", target: "any", value: "заявлени[ея]" }],
  },
  {
    key: "notice",
    name: "Уведомление",
    priority: 50,
    startsDeadline: false,
    closesDeadline: false,
    patterns: [{ type: "regex", target: "any", value: "уведомлени[ея]" }],
  },
];
