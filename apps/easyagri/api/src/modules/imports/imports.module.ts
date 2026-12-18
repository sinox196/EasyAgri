import { Module } from '@nestjs/common';
import { PrismaService } from '../../prisma';
import { IMPORT_REGISTRY, ImportsController } from './imports.controller';
import { agriImports } from './imports.handlers';

@Module({
  controllers: [ImportsController],
  providers: [{ provide: IMPORT_REGISTRY, inject: [PrismaService], useFactory: (prisma: PrismaService) => agriImports(prisma) }],
})
export class ImportsModule {}
