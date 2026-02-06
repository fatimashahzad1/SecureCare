import { Injectable, Inject } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { SessionData } from '../../common/interfaces/audit-log.interface.js';
import { UserRole } from '../../common/enums/user-role.enum.js';

@Injectable()
export class SessionService {
  private readonly SESSION_TIMEOUT_MINUTES: number;

  constructor(
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    private readonly configService: ConfigService,
  ) {
    this.SESSION_TIMEOUT_MINUTES = this.configService.get<number>(
      'SESSION_TIMEOUT_MINUTES',
      30,
    );
  }

  private getSessionKey(userId: string, sessionId: string): string {
    return `session:${userId}:${sessionId}`;
  }

  private getUserSessionsPattern(userId: string): string {
    return `session:${userId}:*`;
  }

  async createSession(
    userId: string,
    role: UserRole,
    metadata?: {
      deviceInfo?: string;
      ipAddress?: string;
    },
  ): Promise<string> {
    const sessionId = randomUUID();
    const now = Date.now();
    const expiresAt = now + this.SESSION_TIMEOUT_MINUTES * 60 * 1000;

    const sessionData: SessionData = {
      userId,
      role,
      deviceInfo: metadata?.deviceInfo,
      ipAddress: metadata?.ipAddress,
      createdAt: now,
      expiresAt,
      lastActivityAt: now,
    };

    await this.cacheManager.set(
      this.getSessionKey(userId, sessionId),
      sessionData,
      this.SESSION_TIMEOUT_MINUTES * 60 * 1000,
    );

    return sessionId;
  }

  async validateSession(
    userId: string,
    sessionId: string,
  ): Promise<SessionData | null> {
    const sessionKey = this.getSessionKey(userId, sessionId);
    const session = await this.cacheManager.get<SessionData>(sessionKey);

    if (!session) {
      return null;
    }

    // Check if session has expired
    if (session.expiresAt < Date.now()) {
      await this.invalidateSession(userId, sessionId);
      return null;
    }

    // Update last activity time and extend session
    session.lastActivityAt = Date.now();
    session.expiresAt = Date.now() + this.SESSION_TIMEOUT_MINUTES * 60 * 1000;

    await this.cacheManager.set(
      sessionKey,
      session,
      this.SESSION_TIMEOUT_MINUTES * 60 * 1000,
    );

    return session;
  }

  async invalidateSession(userId: string, sessionId: string): Promise<void> {
    await this.cacheManager.del(this.getSessionKey(userId, sessionId));
  }

  async invalidateAllUserSessions(userId: string): Promise<void> {
    // Note: This requires scanning Redis keys which may not be available
    // in all cache implementations. For production, consider using Redis
    // directly with SCAN command or maintaining a set of session IDs per user.
    
    // For cache-manager, we'll need to track session IDs separately
    // This is a simplified implementation
    const userSessionsKey = `user_sessions:${userId}`;
    const sessionIds = await this.cacheManager.get<string[]>(userSessionsKey);

    if (sessionIds) {
      await Promise.all(
        sessionIds.map((sid) => this.invalidateSession(userId, sid)),
      );
      await this.cacheManager.del(userSessionsKey);
    }
  }

  async trackSession(userId: string, sessionId: string): Promise<void> {
    const userSessionsKey = `user_sessions:${userId}`;
    const sessionIds =
      (await this.cacheManager.get<string[]>(userSessionsKey)) || [];

    if (!sessionIds.includes(sessionId)) {
      sessionIds.push(sessionId);
      // Store for 7 days (max session lifetime)
      await this.cacheManager.set(
        userSessionsKey,
        sessionIds,
        7 * 24 * 60 * 60 * 1000,
      );
    }
  }

  async removeSessionTracking(userId: string, sessionId: string): Promise<void> {
    const userSessionsKey = `user_sessions:${userId}`;
    const sessionIds = await this.cacheManager.get<string[]>(userSessionsKey);

    if (sessionIds) {
      const filtered = sessionIds.filter((sid) => sid !== sessionId);
      if (filtered.length > 0) {
        await this.cacheManager.set(
          userSessionsKey,
          filtered,
          7 * 24 * 60 * 60 * 1000,
        );
      } else {
        await this.cacheManager.del(userSessionsKey);
      }
    }
  }
}
