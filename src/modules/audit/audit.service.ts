import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WINSTON_MODULE_PROVIDER } from 'nest-winston';
import { Logger } from 'winston';
import { AuditLog } from './entities/audit-log.entity.js';
import { AuditLogData } from '../../common/interfaces/audit-log.interface.js';
import { sanitizeObject } from '../../config/winston.config.js';

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditLog)
    private readonly auditLogRepository: Repository<AuditLog>,
    @Inject(WINSTON_MODULE_PROVIDER)
    private readonly logger: Logger,
  ) {}

  async log(data: AuditLogData): Promise<void> {
    try {
      // Sanitize request body before logging
      const sanitizedData = {
        ...data,
        requestBody: data.requestBody
          ? (sanitizeObject(data.requestBody) as Record<string, unknown>)
          : undefined,
      };

      // Log to Winston (file-based logging)
      this.logger.info('Audit Log', {
        type: 'AUDIT',
        ...sanitizedData,
      });

      // Persist to database for queryable audit trail
      const auditLog = this.auditLogRepository.create(sanitizedData);
      await this.auditLogRepository.save(auditLog);
    } catch (error) {
      // Log error but don't throw - audit logging should not break the application
      this.logger.error('Failed to create audit log', {
        error: error instanceof Error ? error.message : 'Unknown error',
        originalData: sanitizeObject(data),
      });
    }
  }

  async findByUserId(
    userId: string,
    options?: {
      startDate?: Date;
      endDate?: Date;
      limit?: number;
      offset?: number;
    },
  ): Promise<AuditLog[]> {
    const query = this.auditLogRepository
      .createQueryBuilder('audit')
      .where('audit.userId = :userId', { userId })
      .orderBy('audit.timestamp', 'DESC');

    if (options?.startDate) {
      query.andWhere('audit.timestamp >= :startDate', {
        startDate: options.startDate,
      });
    }

    if (options?.endDate) {
      query.andWhere('audit.timestamp <= :endDate', {
        endDate: options.endDate,
      });
    }

    if (options?.limit) {
      query.limit(options.limit);
    }

    if (options?.offset) {
      query.offset(options.offset);
    }

    return query.getMany();
  }

  async findByAction(
    action: string,
    options?: {
      startDate?: Date;
      endDate?: Date;
      limit?: number;
    },
  ): Promise<AuditLog[]> {
    const query = this.auditLogRepository
      .createQueryBuilder('audit')
      .where('audit.action = :action', { action })
      .orderBy('audit.timestamp', 'DESC');

    if (options?.startDate) {
      query.andWhere('audit.timestamp >= :startDate', {
        startDate: options.startDate,
      });
    }

    if (options?.endDate) {
      query.andWhere('audit.timestamp <= :endDate', {
        endDate: options.endDate,
      });
    }

    if (options?.limit) {
      query.limit(options.limit);
    }

    return query.getMany();
  }
}
