import { AuditAction } from '../enums/audit-action.enum.js';
import { UserRole } from '../enums/user-role.enum.js';

export interface AuditLogData {
  userId?: string;
  userRole?: UserRole;
  action: AuditAction;
  resourceType?: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  requestMethod?: string;
  requestPath?: string;
  requestBody?: Record<string, unknown>;
  responseStatus?: number;
  errorMessage?: string;
  sessionId?: string;
  duration?: number;
  metadata?: Record<string, unknown>;
}

export interface SessionData {
  userId: string;
  role: UserRole;
  deviceInfo?: string;
  ipAddress?: string;
  createdAt: number;
  expiresAt: number;
  lastActivityAt: number;
}
