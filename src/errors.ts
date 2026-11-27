export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const errors = {
  badRequest: (message = 'Invalid request') => new HttpError(400, 'bad_request', message),
  notFound: (message = 'Not found') => new HttpError(404, 'not_found', message),
};

export class PoisonFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PoisonFileError';
  }
}

export class TransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientError';
  }
}
