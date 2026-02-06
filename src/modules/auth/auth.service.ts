import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  Inject,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { UserService } from '../user/user.service.js';
import { OtpService } from '../otp/otp.service.js';
import { SessionService } from './session.service.js';
import { AuditService } from '../audit/audit.service.js';
import { RegisterDto, LoginDto, SendOtpDto, VerifyOtpDto } from './dto/index.js';
import { User } from '../user/entities/user.entity.js';
import { JwtPayload } from '../../common/interfaces/jwt-payload.interface.js';
import { AuditAction } from '../../common/enums/audit-action.enum.js';

export interface AuthTokens {
  accessToken: string;
  expiresIn: string;
}

export interface AuthResponse {
  user: Partial<User>;
  tokens: AuthTokens;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly userService: UserService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly otpService: OtpService,
    private readonly sessionService: SessionService,
    private readonly auditService: AuditService,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {}

  async register(
    dto: RegisterDto,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ user: Partial<User>; message: string }> {
    // Validate that at least email or phone is provided
    if (!dto.email && !dto.phone) {
      throw new BadRequestException('Either email or phone is required');
    }

    // If email is provided, password is required
    if (dto.email && !dto.password) {
      throw new BadRequestException('Password is required when registering with email');
    }

    try {
      const user = await this.userService.create({
        email: dto.email,
        phone: dto.phone,
        password: dto.password,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: dto.role,
      });

      // Log successful registration
      await this.auditService.log({
        userId: user.id,
        userRole: user.role,
        action: AuditAction.USER_REGISTERED,
        resourceType: 'User',
        resourceId: user.id,
        ipAddress: metadata?.ipAddress,
        userAgent: metadata?.userAgent,
        metadata: { registrationMethod: dto.email ? 'email' : 'phone' },
      });

      this.logger.info('User registered successfully', {
        userId: user.id,
        role: user.role,
      });

      // Return user without sensitive data
      const { password: _, ...userResponse } = user as User & { password?: string };

      return {
        user: userResponse,
        message: dto.phone
          ? 'Registration successful. Please verify your phone number.'
          : 'Registration successful. Please verify your email.',
      };
    } catch (error) {
      // Log failed registration
      await this.auditService.log({
        action: AuditAction.USER_REGISTRATION_FAILED,
        ipAddress: metadata?.ipAddress,
        userAgent: metadata?.userAgent,
        errorMessage: error instanceof Error ? error.message : 'Unknown error',
      });

      throw error;
    }
  }

  async login(
    dto: LoginDto,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthResponse> {
    let user: User | null = null;

    // Email + Password login
    if (dto.email && dto.password) {
      user = await this.userService.findByEmailWithPassword(dto.email);

      if (!user) {
        await this.logFailedLogin(dto.email, metadata);
        throw new UnauthorizedException('Invalid email or password');
      }

      if (!user.isActive) {
        await this.logFailedLogin(dto.email, metadata, 'Account deactivated');
        throw new UnauthorizedException('Account is deactivated');
      }

      const isValid = await this.userService.validatePassword(user, dto.password);
      if (!isValid) {
        await this.logFailedLogin(dto.email, metadata);
        throw new UnauthorizedException('Invalid email or password');
      }
    }
    // Phone + OTP login
    else if (dto.phone && dto.otp) {
      // Verify OTP
      const isValid = await this.otpService.verify(dto.phone, dto.otp);
      if (!isValid) {
        await this.logFailedLogin(dto.phone, metadata, 'Invalid OTP');
        throw new UnauthorizedException('Invalid OTP');
      }

      user = await this.userService.findByPhone(dto.phone);
      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      if (!user.isActive) {
        throw new UnauthorizedException('Account is deactivated');
      }

      // Mark phone as verified
      await this.userService.verifyPhone(user.id);
    } else {
      throw new BadRequestException(
        'Please provide email/password or phone/otp for login',
      );
    }

    return this.generateAuthResponse(user, metadata);
  }

  async sendOtp(
    dto: SendOtpDto,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ message: string }> {
    // Check if user exists
    const user = await this.userService.findByPhone(dto.phone);

    // Generate OTP regardless of user existence (to prevent user enumeration)
    const otp = await this.otpService.generateAndStore(dto.phone);

    // Log OTP sent event
    await this.auditService.log({
      userId: user?.id,
      userRole: user?.role,
      action: AuditAction.OTP_SENT,
      resourceType: 'OTP',
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
    });

    // In production, send OTP via SMS service
    // For development, log the OTP
    this.logger.info('OTP generated for phone', {
      phone: dto.phone.substring(0, 4) + '****',
      // Only log OTP in development
      ...(this.configService.get('NODE_ENV') === 'development' && { otp }),
    });

    return { message: 'OTP sent successfully' };
  }

  async verifyOtp(
    dto: VerifyOtpDto,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthResponse> {
    const isValid = await this.otpService.verify(dto.phone, dto.otp);

    if (!isValid) {
      await this.auditService.log({
        action: AuditAction.OTP_FAILED,
        ipAddress: metadata?.ipAddress,
        userAgent: metadata?.userAgent,
      });
      throw new UnauthorizedException('Invalid OTP');
    }

    const user = await this.userService.findByPhone(dto.phone);
    if (!user) {
      throw new UnauthorizedException('User not found');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('Account is deactivated');
    }

    // Mark phone as verified
    await this.userService.verifyPhone(user.id);

    await this.auditService.log({
      userId: user.id,
      userRole: user.role,
      action: AuditAction.OTP_VERIFIED,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
    });

    return this.generateAuthResponse(user, metadata);
  }

  async logout(
    userId: string,
    sessionId: string,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ message: string }> {
    // Invalidate the session
    await this.sessionService.invalidateSession(userId, sessionId);
    await this.sessionService.removeSessionTracking(userId, sessionId);

    // Log logout event
    await this.auditService.log({
      userId,
      action: AuditAction.LOGOUT,
      sessionId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
    });

    this.logger.info('User logged out', { userId, sessionId });

    return { message: 'Logged out successfully' };
  }

  async logoutAllDevices(
    userId: string,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<{ message: string }> {
    await this.sessionService.invalidateAllUserSessions(userId);

    await this.auditService.log({
      userId,
      action: AuditAction.SESSION_INVALIDATED,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
      metadata: { type: 'all_devices' },
    });

    return { message: 'Logged out from all devices' };
  }

  async getProfile(userId: string): Promise<Partial<User>> {
    const user = await this.userService.findByIdOrFail(userId);
    const { password: _, ...userResponse } = user as User & { password?: string };
    return userResponse;
  }

  private async generateAuthResponse(
    user: User,
    metadata?: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthResponse> {
    // Create session
    const sessionId = await this.sessionService.createSession(user.id, user.role, {
      ipAddress: metadata?.ipAddress,
      deviceInfo: metadata?.userAgent,
    });

    // Track session for bulk invalidation
    await this.sessionService.trackSession(user.id, sessionId);

    // Generate JWT
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: user.role,
      sessionId,
    };

    const expiresIn = this.configService.get<string>('JWT_EXPIRATION', '15m');
    const accessToken = this.jwtService.sign(payload);

    // Update last login
    await this.userService.updateLastLogin(user.id);

    // Log successful login
    await this.auditService.log({
      userId: user.id,
      userRole: user.role,
      action: AuditAction.LOGIN_SUCCESS,
      sessionId,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
    });

    this.logger.info('User logged in', { userId: user.id, sessionId });

    // Return user without password
    const { password: _, ...userResponse } = user as User & { password?: string };

    return {
      user: userResponse,
      tokens: {
        accessToken,
        expiresIn,
      },
    };
  }

  private async logFailedLogin(
    identifier: string,
    metadata?: { ipAddress?: string; userAgent?: string },
    reason?: string,
  ): Promise<void> {
    await this.auditService.log({
      action: AuditAction.LOGIN_FAILURE,
      ipAddress: metadata?.ipAddress,
      userAgent: metadata?.userAgent,
      errorMessage: reason || 'Invalid credentials',
      metadata: { identifier: identifier.substring(0, 4) + '****' },
    });

    this.logger.warn('Failed login attempt', {
      identifier: identifier.substring(0, 4) + '****',
      reason,
    });
  }
}
