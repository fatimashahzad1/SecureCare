import { Injectable, Inject, BadRequestException } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { ConfigService } from '@nestjs/config';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';

interface OtpData {
  otp: string;
  attempts: number;
  createdAt: number;
}

interface LockoutData {
  lockedUntil: number;
}

@Injectable()
export class OtpService {
  private readonly OTP_LENGTH = 6;
  private readonly OTP_EXPIRY_MINUTES: number;
  private readonly MAX_ATTEMPTS: number;
  private readonly LOCKOUT_MINUTES: number;

  constructor(
    @Inject(CACHE_MANAGER)
    private readonly cacheManager: Cache,
    private readonly configService: ConfigService,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {
    this.OTP_EXPIRY_MINUTES = this.configService.get<number>(
      'OTP_EXPIRY_MINUTES',
      5,
    );
    this.MAX_ATTEMPTS = this.configService.get<number>('OTP_MAX_ATTEMPTS', 3);
    this.LOCKOUT_MINUTES = this.configService.get<number>(
      'OTP_LOCKOUT_MINUTES',
      15,
    );
  }

  private generateOtp(): string {
    // Generate a cryptographically secure random OTP
    const digits = '0123456789';
    let otp = '';
    const array = new Uint32Array(this.OTP_LENGTH);
    crypto.getRandomValues(array);
    for (let i = 0; i < this.OTP_LENGTH; i++) {
      otp += digits[array[i] % 10];
    }
    return otp;
  }

  private getOtpKey(identifier: string): string {
    return `otp:${identifier}`;
  }

  private getLockoutKey(identifier: string): string {
    return `otp_lockout:${identifier}`;
  }

  async isLockedOut(identifier: string): Promise<boolean> {
    const lockout = await this.cacheManager.get<LockoutData>(
      this.getLockoutKey(identifier),
    );
    if (lockout && lockout.lockedUntil > Date.now()) {
      return true;
    }
    return false;
  }

  async getRemainingLockoutTime(identifier: string): Promise<number> {
    const lockout = await this.cacheManager.get<LockoutData>(
      this.getLockoutKey(identifier),
    );
    if (lockout && lockout.lockedUntil > Date.now()) {
      return Math.ceil((lockout.lockedUntil - Date.now()) / 1000 / 60);
    }
    return 0;
  }

  async generateAndStore(identifier: string): Promise<string> {
    // Check if user is locked out
    if (await this.isLockedOut(identifier)) {
      const remainingMinutes = await this.getRemainingLockoutTime(identifier);
      throw new BadRequestException(
        `Too many failed attempts. Please try again in ${remainingMinutes} minutes.`,
      );
    }

    const otp = this.generateOtp();
    const otpData: OtpData = {
      otp,
      attempts: 0,
      createdAt: Date.now(),
    };

    // Store OTP with expiry
    await this.cacheManager.set(
      this.getOtpKey(identifier),
      otpData,
      this.OTP_EXPIRY_MINUTES * 60 * 1000, // Convert to milliseconds
    );

    this.logger.info('OTP generated', {
      identifier: identifier.substring(0, 4) + '****',
      expiryMinutes: this.OTP_EXPIRY_MINUTES,
    });

    return otp;
  }

  async verify(identifier: string, inputOtp: string): Promise<boolean> {
    // Check if user is locked out
    if (await this.isLockedOut(identifier)) {
      const remainingMinutes = await this.getRemainingLockoutTime(identifier);
      throw new BadRequestException(
        `Too many failed attempts. Please try again in ${remainingMinutes} minutes.`,
      );
    }

    const otpKey = this.getOtpKey(identifier);
    const otpData = await this.cacheManager.get<OtpData>(otpKey);

    if (!otpData) {
      throw new BadRequestException('OTP expired or not found. Please request a new one.');
    }

    // Check if OTP matches
    if (otpData.otp === inputOtp) {
      // OTP is valid - delete it to prevent reuse
      await this.cacheManager.del(otpKey);
      this.logger.info('OTP verified successfully', {
        identifier: identifier.substring(0, 4) + '****',
      });
      return true;
    }

    // OTP doesn't match - increment attempts
    otpData.attempts += 1;

    if (otpData.attempts >= this.MAX_ATTEMPTS) {
      // Lock out the user
      await this.cacheManager.set(
        this.getLockoutKey(identifier),
        { lockedUntil: Date.now() + this.LOCKOUT_MINUTES * 60 * 1000 },
        this.LOCKOUT_MINUTES * 60 * 1000,
      );
      await this.cacheManager.del(otpKey);

      this.logger.warn('OTP lockout triggered', {
        identifier: identifier.substring(0, 4) + '****',
        lockoutMinutes: this.LOCKOUT_MINUTES,
      });

      throw new BadRequestException(
        `Too many failed attempts. Please try again in ${this.LOCKOUT_MINUTES} minutes.`,
      );
    }

    // Update attempts count
    const remainingTtl =
      this.OTP_EXPIRY_MINUTES * 60 * 1000 - (Date.now() - otpData.createdAt);
    if (remainingTtl > 0) {
      await this.cacheManager.set(otpKey, otpData, remainingTtl);
    }

    const remainingAttempts = this.MAX_ATTEMPTS - otpData.attempts;
    throw new BadRequestException(
      `Invalid OTP. ${remainingAttempts} attempt(s) remaining.`,
    );
  }

  async invalidate(identifier: string): Promise<void> {
    await this.cacheManager.del(this.getOtpKey(identifier));
  }
}
