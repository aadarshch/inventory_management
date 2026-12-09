export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) =>
  new ApiError(400, 'BAD_REQUEST', message, details);

export const notFound = (resource) =>
  new ApiError(404, 'NOT_FOUND', `${resource} not found`);

export const conflict = (message, details) =>
  new ApiError(409, 'CONFLICT', message, details);

export const unprocessable = (message, details) =>
  new ApiError(422, 'VALIDATION_ERROR', message, details);
