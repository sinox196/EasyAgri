import { Module } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { InventoryEngine } from '../inventory/inventory.engine';
import { OrganizationsService } from '../organizations/organizations.service';
import { IMPORT_REGISTRY, ImportsController } from './imports.controller';
import { stockImports } from './imports.handlers';

@Module({
  controllers: [ImportsController],
  providers: [
    {
      provide: IMPORT_REGISTRY,
      inject: [PrismaService, InventoryEngine, OrganizationsService],
      useFactory: (prisma: PrismaService, engine: InventoryEngine, orgs: OrganizationsService) => stockImports(prisma, engine, orgs),
    },
  ],
})
export class ImportsModule {}
