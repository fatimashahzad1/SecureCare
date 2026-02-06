import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, tap, catchError, throwError } from 'rxjs';
import { Request, Response } from 'express';
import { AuditService } from '../../modules/audit/audit.service.js';
import { AuditAction } from '../enums/audit-action.enum.js';
import { AUDIT_ACTION_KEY } from '../decorators/audit-action.decorator.js';
import { JwtPayload } from '../interfaces/jwt-payload.interface.js';

interface AuthenticatedRequest extends Request {
  user?: JwtPayload;
}

@Injectable()
export class AuditLogInterceptor implements NestInterceptor {
  constructor(
    private readonly auditService: AuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const response = context.switchToHttp().getResponse<Response>();
    const startTime = Date.now();

    // Get audit metadata from decorator if present
    const auditMeta = this.reflector.get<{
      action: AuditAction;
      resourceType?: string;
    }>(AUDIT_ACTION_KEY, context.getHandler());

    // Extract user info from JWT payload
    const user = request.user;

    const baseLogData = {
      userId: user?.sub,
      userRole: user?.role,
      sessionId: user?.sessionId,
      ipAddress: this.getClientIp(request),
      userAgent: request.headers['user-agent']?.substring(0, 500),
      requestMethod: request.method,
      requestPath: request.path,
      requestBody: request.body as Record<string, unknown>,
    };

    return next.handle().pipe(
      tap(() => {
        // Log successful requests
        if (auditMeta) {
          this.auditService.log({
            ...baseLogData,
            action: auditMeta.action,
            resourceType: auditMeta.resourceType,
            responseStatus: response.statusCode,
            duration: Date.now() - startTime,
          });
        }
      }),
      catchError((error) => {
        // Log failed requests
        const action = auditMeta?.action || this.inferActionFromRequest(request);

        this.auditService.log({
          ...baseLogData,
          action,
          resourceType: auditMeta?.resourceType,
          responseStatus: error.status || 500,
          errorMessage: error.message,
          duration: Date.now() - startTime,
        });

        return throwError(() => error);
      }),
    );
  }

  private getClientIp(request: Request): string {
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
      return forwarded.split(',')[0].trim();
    }
    if (Array.isArray(forwarded)) {
      return forwarded[0];
    }
    return request.ip || request.socket.remoteAddress || 'unknown';
  }

  private inferActionFromRequest(request: Request): AuditAction {
    const path = request.path.toLowerCase();
    const method = request.method.toUpperCase();

    if (path.includes('/auth/login')) {
      return AuditAction.LOGIN_FAILURE;
    }
    if (path.includes('/auth/register')) {
      return AuditAction.USER_REGISTRATION_FAILED;
    }
    if (path.includes('/auth/otp')) {
      return AuditAction.OTP_FAILED;
    }

    switch (method) {
      case 'POST':
        return AuditAction.RESOURCE_CREATED;
      case 'PUT':
      case 'PATCH':
        return AuditAction.RESOURCE_UPDATED;
      case 'DELETE':
        return AuditAction.RESOURCE_DELETED;
      default:
        return AuditAction.RESOURCE_ACCESSED;
    }
  }
}
