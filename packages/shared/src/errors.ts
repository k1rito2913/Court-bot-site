// Ожидаемая ошибка.
export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode = 500,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class NotFoundError extends AppError {
  constructor(entity: string, id?: string) {
    super(`${entity}${id ? ` (${id})` : ""} не найден`, "NOT_FOUND", 404);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, "VALIDATION_ERROR", 400, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Недостаточно прав") {
    super(message, "FORBIDDEN", 403);
  }
}

// Временный сбой.
export class TransientError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, "TRANSIENT", 503, details);
  }
}

// Постоянный сбой.
export class PermanentError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, "PERMANENT", 502, details);
  }
}

export const isTransient = (err: unknown): boolean => err instanceof TransientError;

export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);
