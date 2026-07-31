import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodSchema } from 'zod';

/**
 * Bridges a Zod schema into Nest's pipe system so controller bodies are parsed
 * and narrowed by the exact same schemas the shared package exports
 * (createRuleSchema, updateRuleSchema, breakpointEditSchema, ...).
 *
 * Usage:
 *   @Body(new ZodValidationPipe(createRuleSchema)) dto: CreateRuleInput
 */
export class ZodValidationPipe<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: ZodSchema<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException({
        message: 'Validation failed',
        issues: result.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
          code: i.code,
        })),
      });
    }
    return result.data;
  }
}
