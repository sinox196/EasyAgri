import { Module } from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { IMPORT_REGISTRY, ImportsController } from './imports.controller';
import { comptaImports } from './imports.handlers';

@Module({
  controllers: [ImportsController],
  providers: [{ provide: IMPORT_REGISTRY, inject: [PrismaService], useFactory: (prisma: PrismaService) => comptaImports(prisma) }],
})
export class ImportsModule {}
