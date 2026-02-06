import {
  IsEmail,
  IsString,
  IsOptional,
  MinLength,
  IsPhoneNumber,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class LoginDto {
  @IsOptional()
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @Transform(({ value }) => value?.toLowerCase().trim())
  email?: string;

  @ValidateIf((o) => o.email !== undefined)
  @IsString()
  @MinLength(1, { message: 'Password is required' })
  password?: string;

  @IsOptional()
  @IsPhoneNumber(undefined, { message: 'Please provide a valid phone number' })
  @Transform(({ value }) => value?.trim())
  phone?: string;

  @ValidateIf((o) => o.phone !== undefined && o.email === undefined)
  @IsString()
  @MinLength(6, { message: 'OTP must be 6 digits' })
  otp?: string;
}
