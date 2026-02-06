import { UserRole } from '../enums/user-role.enum.js';

export interface JwtPayload {
  sub: string; // User ID
  email?: string;
  phone?: string;
  role: UserRole;
  sessionId: string;
  iat?: number;
  exp?: number;
}

export interface JwtRefreshPayload {
  sub: string;
  sessionId: string;
  type: 'refresh';
}
