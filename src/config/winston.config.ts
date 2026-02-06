import { WinstonModuleOptions } from 'nest-winston';
import * as winston from 'winston';
import 'winston-daily-rotate-file';

const LOG_DIR = process.env.LOG_DIR || './logs';
const LOG_RETENTION_DAYS = process.env.LOG_RETENTION_DAYS || '2555'; // 7 years for HIPAA

// Sensitive fields to redact from logs
const SENSITIVE_FIELDS = [
  'password',
  'otp',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'ssn',
  'socialSecurityNumber',
  'dateOfBirth',
  'dob',
  'medicalRecordNumber',
  'mrn',
  'diagnosis',
  'creditCard',
  'cvv',
];

// Fields to partially mask (show last 4 characters)
const PARTIAL_MASK_FIELDS = ['email', 'phone', 'phoneNumber'];

function maskValue(value: string, showLast = 4): string {
  if (!value || value.length <= showLast) {
    return '****';
  }
  return '*'.repeat(value.length - showLast) + value.slice(-showLast);
}

function sanitizeObject(obj: unknown): unknown {
  if (obj === null || obj === undefined) {
    return obj;
  }

  if (typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const lowerKey = key.toLowerCase();

    if (SENSITIVE_FIELDS.some((field) => lowerKey.includes(field.toLowerCase()))) {
      sanitized[key] = '[REDACTED]';
    } else if (PARTIAL_MASK_FIELDS.some((field) => lowerKey.includes(field.toLowerCase()))) {
      sanitized[key] = typeof value === 'string' ? maskValue(value) : '[REDACTED]';
    } else if (typeof value === 'object') {
      sanitized[key] = sanitizeObject(value);
    } else {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

const sanitizeFormat = winston.format((info) => {
  return sanitizeObject(info) as winston.Logform.TransformableInfo;
});

export const winstonConfig: WinstonModuleOptions = {
  transports: [
    // Console transport for development
    new winston.transports.Console({
      level: process.env.LOG_LEVEL || 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        winston.format.colorize(),
        sanitizeFormat(),
        winston.format.printf(({ timestamp, level, message, ...meta }) => {
          const metaStr = Object.keys(meta).length ? JSON.stringify(meta) : '';
          return `${timestamp} [${level}]: ${message} ${metaStr}`;
        }),
      ),
    }),

    // Daily rotating file for audit logs (HIPAA requirement)
    new winston.transports.DailyRotateFile({
      filename: `${LOG_DIR}/audit-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxFiles: `${LOG_RETENTION_DAYS}d`,
      level: 'info',
      format: winston.format.combine(
        winston.format.timestamp(),
        sanitizeFormat(),
        winston.format.json(),
      ),
    }),

    // Separate file for errors
    new winston.transports.DailyRotateFile({
      filename: `${LOG_DIR}/error-%DATE%.log`,
      datePattern: 'YYYY-MM-DD',
      maxFiles: `${LOG_RETENTION_DAYS}d`,
      level: 'error',
      format: winston.format.combine(
        winston.format.timestamp(),
        sanitizeFormat(),
        winston.format.json(),
      ),
    }),
  ],
};

export { sanitizeObject };
