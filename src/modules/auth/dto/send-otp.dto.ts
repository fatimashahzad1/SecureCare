import { IsPhoneNumber } from 'class-validator';
import { Transform } from 'class-transformer';

export class SendOtpDto {
  @IsPhoneNumber(undefined, { message: 'Please provide a valid phone number' })
  @Transform(({ value }) => value?.trim())
  phone: string;
}
