export default class HttpError extends Error {
  status: number;
  // Optional detail returned as `errors` (e.g. the rows of a bulk import that failed).
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
