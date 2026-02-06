import {
  Controller,
  Post,
  Get,
  Body,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AuthService, AuthResponse } from './auth.service.js';
import { RegisterDto, LoginDto, SendOtpDto, VerifyOtpDto } from './dto/index.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { AuditLog } from '../../common/decorators/audit-action.decorator.js';
import { AuditAction } from '../../common/enums/audit-action.enum.js';
import type { JwtPayload } from '../../common/interfaces/jwt-payload.interface.js';
import type { User } from '../user/entities/user.entity.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // 5 requests per minute
  @AuditLog(AuditAction.USER_REGISTERED, 'User')
  async register(
    @Body() dto: RegisterDto,
    @Req() req: Request,
  ): Promise<{ user: Partial<User>; message: string }> {
    return this.authService.register(dto, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // 5 requests per minute
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
  ): Promise<AuthResponse> {
    return this.authService.login(dto, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('send-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 3, ttl: 600000 } }) // 3 requests per 10 minutes
  @AuditLog(AuditAction.OTP_SENT, 'OTP')
  async sendOtp(
    @Body() dto: SendOtpDto,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.sendOtp(dto, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Public()
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 300000 } }) // 5 requests per 5 minutes
  async verifyOtp(
    @Body() dto: VerifyOtpDto,
    @Req() req: Request,
  ): Promise<AuthResponse> {
    return this.authService.verifyOtp(dto, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @AuditLog(AuditAction.LOGOUT, 'Session')
  async logout(
    @CurrentUser() user: JwtPayload,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.logout(user.sub, user.sessionId, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Post('logout-all')
  @HttpCode(HttpStatus.OK)
  @AuditLog(AuditAction.SESSION_INVALIDATED, 'Session')
  async logoutAll(
    @CurrentUser() user: JwtPayload,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    return this.authService.logoutAllDevices(user.sub, {
      ipAddress: this.getClientIp(req),
      userAgent: req.headers['user-agent'],
    });
  }

  @Get('me')
  @AuditLog(AuditAction.RESOURCE_ACCESSED, 'User')
  async getProfile(@CurrentUser() user: JwtPayload): Promise<Partial<User>> {
    return this.authService.getProfile(user.sub);
  }

  private getClientIp(req: Request): string {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string') {
      return forwarded.split(',')[0].trim();
    }
    if (Array.isArray(forwarded)) {
      return forwarded[0];
    }
    return req.ip || req.socket.remoteAddress || 'unknown';
  }
}
