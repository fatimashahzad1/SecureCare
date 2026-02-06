import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHello(): string {
    return 'Secure Care API - HIPAA Compliant Healthcare Platform';
  }
}
