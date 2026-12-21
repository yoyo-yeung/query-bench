import { z } from 'zod'
import {
  DatabaseIndexSchema,
  DatabaseSchemaSchema,
} from '../sql-execution/database/protocol'
import { ExecutionPlanSchema } from '../execution-plans/types'
import { BenchmarkSummarySchema } from '../benchmarking/types'
import { CorrectnessReportSchema } from '../correctness/types'

export const OpenRouterModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  context_length: z.number().int().positive(),
  pricing: z.object({
    prompt: z.string(),
    completion: z.string(),
  }),
  supported_parameters: z.array(z.string()).optional(),
  endpoints: z.array(z.string()).optional(),
})
export type OpenRouterModel = z.infer<typeof OpenRouterModelSchema>

export const OpenRouterModelsResponseSchema = z.object({
  data: z.array(OpenRouterModelSchema),
})

export const OptimizationProposalSchema = z.object({
  title: z.string().trim().min(1).max(120),
  explanation: z.string().trim().min(1).max(4_000),
  candidateSql: z.string().trim().min(1).max(20_000),
  setupSql: z.string().trim().max(20_000).optional(),
  assumptions: z.array(z.string().trim().min(1)).min(1).max(10),
  expectedPerformanceCharacteristics: z
    .array(z.string().trim().min(1))
    .min(1)
    .max(10),
  potentialTradeoffs: z.array(z.string().trim().min(1)).min(1).max(10),
})
export type OptimizationProposal = z.infer<typeof OptimizationProposalSchema>

export const OptimizationResponseSchema = z.object({
  proposals: z.array(OptimizationProposalSchema).min(1).max(5),
})
export type OptimizationResponse = z.infer<typeof OptimizationResponseSchema>

export const AIContextSchema = z
  .object({
    baselineSql: z.string().trim().min(1).max(20_000),
    schema: DatabaseSchemaSchema,
    indexes: z.array(DatabaseIndexSchema),
    executionPlan: ExecutionPlanSchema.nullable(),
    benchmarkSummary: BenchmarkSummarySchema.nullable(),
    correctness: CorrectnessReportSchema.nullable(),
    includeRawRows: z.boolean(),
    rawRows: z.array(z.record(z.string(), z.unknown())).optional(),
  })
  .refine(
    (context) =>
      !context.includeRawRows ||
      (context.rawRows !== undefined && context.rawRows.length > 0),
    {
      message:
        'Raw rows require explicit approval and at least one approved row.',
      path: ['rawRows'],
    },
  )
export type AIContext = z.infer<typeof AIContextSchema>

export const AIRequestOptionsSchema = z.object({
  model: z.string().trim().min(1),
  timeoutMs: z.number().int().min(1_000).max(120_000),
})
export type AIRequestOptions = z.infer<typeof AIRequestOptionsSchema>

export const OPTIMIZATION_RESPONSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['proposals'],
  properties: {
    proposals: {
      type: 'array',
      minItems: 1,
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title',
          'explanation',
          'candidateSql',
          'assumptions',
          'expectedPerformanceCharacteristics',
          'potentialTradeoffs',
        ],
        properties: {
          title: { type: 'string', minLength: 1, maxLength: 120 },
          explanation: { type: 'string', minLength: 1, maxLength: 4_000 },
          candidateSql: {
            type: 'string',
            minLength: 1,
            maxLength: 20_000,
          },
          setupSql: {
            type: 'string',
            maxLength: 20_000,
          },
          assumptions: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string', minLength: 1 },
          },
          expectedPerformanceCharacteristics: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string', minLength: 1 },
          },
          potentialTradeoffs: {
            type: 'array',
            minItems: 1,
            maxItems: 10,
            items: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  },
} as const
