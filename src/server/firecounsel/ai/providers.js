// The part of Fire Counsel's providers.js that the shared copies import.
export class AiError extends Error {
  constructor(status, message, code, { retryable = false, cause } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
    if (cause) this.cause = cause;
  }
}
