import { Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import {
  contractSchema,
  createEmployeeSchema,
  employeeListQuery,
  identitySchema,
  leaveSchema,
  qualificationSchema,
  statusReasonSchema,
  updateEmployeeSchema,
} from '@easy/rh-shared';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../../common/context';
import { ZBody, ZQuery } from '../../common/zod';
import { EmployeesService } from './employees.service';

type Body<S extends z.ZodType> = z.infer<S>;

@Controller('employees')
export class EmployeesController {
  constructor(private readonly employees: EmployeesService) {}

  @Get()
  @RequirePermission('employees.read')
  list(@CurrentUser() u: AuthUser, @ZQuery(employeeListQuery) q: Body<typeof employeeListQuery>) {
    return this.employees.list(u, q);
  }

  @Post()
  @RequirePermission('employees.write')
  create(@CurrentUser() u: AuthUser, @ZBody(createEmployeeSchema) body: Body<typeof createEmployeeSchema>) {
    return this.employees.create(u, body);
  }

  @Get(':id')
  @RequirePermission('employees.read')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.get(u, id);
  }

  @Patch(':id')
  @RequirePermission('employees.write')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(updateEmployeeSchema) body: Body<typeof updateEmployeeSchema>) {
    return this.employees.update(u, id, body);
  }

  @Post(':id/suspend')
  @RequirePermission('employees.write')
  suspend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(statusReasonSchema) body: Body<typeof statusReasonSchema>) {
    return this.employees.setStatus(u, id, 'suspend', body.reason);
  }

  @Post(':id/reactivate')
  @RequirePermission('employees.write')
  reactivate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(statusReasonSchema) body: Body<typeof statusReasonSchema>) {
    return this.employees.setStatus(u, id, 'reactivate', body.reason);
  }

  @Post(':id/leave')
  @RequirePermission('employees.write')
  leave(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(leaveSchema) body: Body<typeof leaveSchema>) {
    return this.employees.setStatus(u, id, 'leave', body.reason, body.leftOn);
  }

  @Post(':id/contracts')
  @RequirePermission('contracts.write')
  addContract(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(contractSchema) body: Body<typeof contractSchema>) {
    return this.employees.addContract(u, id, body);
  }

  @Post(':id/qualifications')
  @RequirePermission('qualifications.write')
  addQualification(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(qualificationSchema) body: Body<typeof qualificationSchema>) {
    return this.employees.upsertQualification(u, id, body);
  }

  @Put(':id/qualifications/:qid')
  @RequirePermission('qualifications.write')
  updateQualification(
    @CurrentUser() u: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('qid', ParseUUIDPipe) qid: string,
    @ZBody(qualificationSchema) body: Body<typeof qualificationSchema>,
  ) {
    return this.employees.upsertQualification(u, id, body, qid);
  }

  @Delete(':id/qualifications/:qid')
  @RequirePermission('qualifications.write')
  deleteQualification(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('qid', ParseUUIDPipe) qid: string) {
    return this.employees.deleteQualification(u, id, qid);
  }

  @Get(':id/identity')
  @RequirePermission('identity.read')
  identity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.getIdentity(u, id);
  }

  @Put(':id/identity')
  @RequirePermission('identity.write')
  putIdentity(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @ZBody(identitySchema) body: Body<typeof identitySchema>) {
    return this.employees.putIdentity(u, id, body);
  }

  @Get(':id/badge')
  @RequirePermission('badges.manage')
  badge(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.badge(u, id);
  }

  @Post(':id/badge/regenerate')
  @RequirePermission('badges.manage')
  regenerate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.employees.regenerateBadge(u, id);
  }
}
