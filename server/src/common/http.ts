import { BadRequestException } from '@nestjs/common'
import type { z } from 'zod'

export function parseWithSchema<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input)
  if (!result.success) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: `请求参数不符合要求：${result.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`).join('；')}`,
      details: result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    })
  }
  return result.data as z.output<S>
}
