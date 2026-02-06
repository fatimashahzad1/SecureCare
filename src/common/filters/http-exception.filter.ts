import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Inject,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { AuditService } from '../../modules/audit/audit.service.js';
import { AuditAction } from '../enums/audit-action.enum.js';
import { JwtPayload } from '../interfaces/jwt-payload.interface.js';

interface AuthenticatedRequest extends Request {
  user?: JwtPayload;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  constructor(
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
    private readonly auditService: AuditService,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<AuthenticatedRequest>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.message
        : 'Internal server error';

    const errorResponse = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
    };

    // Log the error
    this.logger.error('HTTP Exception', {
      status,
      message,
      path: request.url,
      method: request.method,
      userId: request.user?.sub,
      stack: exception instanceof Error ? exception.stack : undefined,
    });

    // Log security-related exceptions to audit trail
    if (status === HttpStatus.UNAUTHORIZED) {
      this.auditService.log({
        userId: request.user?.sub,
        userRole: request.user?.role,
        action: AuditAction.UNAUTHORIZED_ACCESS,
        ipAddress: this.getClientIp(request),
        userAgent: request.headers['user-agent']?.substring(0, 500),
        requestMethod: request.method,
        requestPath: request.path,
        responseStatus: status,
        errorMessage: message,
      });
    } else if (status === HttpStatus.FORBIDDEN) {
      this.auditService.log({
        userId: request.user?.sub,
        userRole: request.user?.role,
        action: AuditAction.PERMISSION_DENIED,
        ipAddress: this.getClientIp(request),
        userAgent: request.headers['user-agent']?.substring(0, 500),
        requestMethod: request.method,
        requestPath: request.path,
        responseStatus: status,
        errorMessage: message,
      });
    } else if (status === HttpStatus.TOO_MANY_REQUESTS) {
      this.auditService.log({
        userId: request.user?.sub,
        userRole: request.user?.role,
        action: AuditAction.RATE_LIMIT_EXCEEDED,
        ipAddress: this.getClientIp(request),
        userAgent: request.headers['user-agent']?.substring(0, 500),
        requestMethod: request.method,
        requestPath: request.path,
        responseStatus: status,
        errorMessage: message,
      });
    }

    response.status(status).json(errorResponse);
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
}
