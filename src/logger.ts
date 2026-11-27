import pino, { type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export const REDACT_CENSOR = '[REDACTED]';

export const redactPaths = [
  'req.headers.authorization',
  'email',
  'token',
  'password',
  'sftpPassword',
  'accessKeyId',
  'secretAccessKey',
  '*.password',
  '*.token',
  '*.secretAccessKey',
  '*.authorization',
];

export function loggerOptions(level = 'info'): LoggerOptions {
  return { level, redact: { paths: redactPaths, censor: REDACT_CENSOR } };
}

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  return pino(loggerOptions(level), destination);
}
