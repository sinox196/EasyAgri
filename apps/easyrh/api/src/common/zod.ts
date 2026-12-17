import { ArgumentMetadata, Body, Injectable, PipeTransform, Query } from '@nestjs/common';
import { ZodType } from 'zod';

@Injectable()
export class ZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}
  transform(value: unknown, _meta: ArgumentMetadata) {
    return this.schema.parse(value ?? {});
  }
}

export const ZBody = (schema: ZodType) => Body(new ZodPipe(schema));
export const ZQuery = (schema: ZodType) => Query(new ZodPipe(schema));
