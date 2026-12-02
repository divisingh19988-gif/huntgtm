/**
 * One error shape for CLI, MCP and REST: {status, code, retryable, changed}.
 * `changed` says whether any state was written before the failure.
 */
export class HuntError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;
  readonly changed: boolean;

  constructor(status: number, code: string, message: string, retryable = false, changed = false) {
    super(message);
    this.name = "HuntError";
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    this.changed = changed;
  }

  toJSON() {
    return {
      status: this.status,
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      changed: this.changed,
    };
  }
}

export const staleRevision = (table: string, id: string, expected: number, actual: number) =>
  new HuntError(
    409,
    "stale_revision",
    `${table} ${id} is at revision ${actual}, you sent ${expected}. Read it again and retry.`,
  );

export const notFound = (table: string, id: string) =>
  new HuntError(404, "not_found", `${table} ${id} not found`);
