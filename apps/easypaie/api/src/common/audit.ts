import { Global, Injectable, Module } from '@nestjs/common';
import { Prisma, PrismaService, Tx } from '../prisma';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Noms des champs modifiés, jamais les valeurs des données sensibles. */
  data?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async log(user: { userId: string | null; ip?: string } | null, e: AuditEntry, tx?: Tx) {
    await (tx ?? this.prisma).auditLog.create({
      data: {
        userId: user?.userId ?? null,
        action: e.action,
        entityType: e.entityType,
        entityId: e.entityId ?? null,
        data: (e.data ?? undefined) as Prisma.InputJsonValue | undefined,
        ip: user?.ip ?? null,
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
