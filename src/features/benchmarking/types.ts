import { z } from 'zod'
import {
  DatasetConfigSchema,
  type DatasetConfig,
} from '../dataset-generation/types'
import { calculateDatasetFingerprint } from '../dataset-generation/generation'
import {
  WorkspaceSnapshotMetadataSchema,
  type WorkspaceSnapshot,
} from '../sql-execution/database/protocol'
import {
  ExecutionPlanSchema,
  PlanCollectionConfigSchema,
  type PlanCollectionConfig,
} from '../execution-plans/types'
import {
  CorrectnessConfigSchema,
  CorrectnessReportSchema,
  type CorrectnessConfig,
} from '../correctness/types'

export const PGLITE_ENGINE_VERSION = '0.6.3'
export const BENCHMARK_METHODOLOGY_VERSION = 4
export const WORKSPACE_BENCHMARK_METHODOLOGY_VERSION = 5

export const BenchmarkExecutionLimitsSchema = z.object({
  queryTimeoutMs: z.number().int().min(100).max(120_000),
  maxRows: z.number().int().min(1).max(100_000),
})

export type BenchmarkExecutionLimits = z.infer<
  typeof BenchmarkExecutionLimitsSchema
>

export const BenchmarkExperimentConfigSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1_000),
    datasetConfig: DatasetConfigSchema,
    datasetFingerprint: z
      .string()
      .regex(/^(dset-[0-9a-f]{8}|snapshot-[0-9a-f]{64})$/),
    workspaceSnapshot: WorkspaceSnapshotMetadataSchema.optional(),
    baselineSql: z.string().trim().min(1),
    candidateSql: z.string().trim().min(1),
    baselineSetupSql: z.string(),
    candidateSetupSql: z.string(),
    warmupIterations: z.number().int().min(0).max(20),
    measuredIterations: z.number().int().min(1).max(100),
    databaseEngineVersion: z.string().trim().min(1),
    executionLimits: BenchmarkExecutionLimitsSchema,
    methodologyVersion: z.number().int().positive(),
    alternateExecutionOrder: z.boolean(),
    planCollection: PlanCollectionConfigSchema.default({
      mode: 'estimated',
      analyzeApproved: false,
      allowDestructiveAnalyze: false,
    }),
    correctnessConfig: CorrectnessConfigSchema.default({
      enabled: false,
      comparison: {
        mode: 'multiset',
        floatingTolerance: 0,
      },
      testCases: [],
    }),
  })
  .superRefine((config, context) => {
    if (
      config.datasetFingerprint !==
      (config.workspaceSnapshot?.fingerprint ??
        calculateDatasetFingerprint(config.datasetConfig))
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'The dataset fingerprint does not match the dataset configuration.',
        path: ['datasetFingerprint'],
      })
    }
    if (
      config.planCollection.mode === 'analyzed' &&
      !config.planCollection.analyzeApproved
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'EXPLAIN ANALYZE requires explicit approval in planCollection.',
        path: ['planCollection', 'analyzeApproved'],
      })
    }
  })

export type BenchmarkExperimentConfig = z.infer<
  typeof BenchmarkExperimentConfigSchema
>

export type BenchmarkPlanCollectionConfig = PlanCollectionConfig
export type BenchmarkCorrectnessConfig = CorrectnessConfig

export const BenchmarkVariantSchema = z.enum(['baseline', 'candidate'])

export type BenchmarkVariant = z.infer<typeof BenchmarkVariantSchema>

export const BenchmarkFailureSchema = z.object({
  variant: BenchmarkVariantSchema,
  phase: z.enum(['dataset', 'setup', 'warmup', 'measured', 'plan']),
  iteration: z.number().int().positive().optional(),
  message: z.string(),
  code: z.string().optional(),
  occurredAt: z.string().datetime(),
})

export type BenchmarkFailure = z.infer<typeof BenchmarkFailureSchema>

export const BenchmarkRawMeasurementSchema = z.object({
  variant: BenchmarkVariantSchema,
  iteration: z.number().int().positive(),
  phase: z.enum(['warmup', 'measured']),
  status: z.enum(['success', 'failure']),
  startedAt: z.string().datetime(),
  engineDurationMs: z.number().nonnegative().optional(),
  clientElapsedMs: z.number().nonnegative().optional(),
  rowCount: z.number().int().nonnegative().optional(),
  resultFingerprint: z.string().optional(),
  error: z.string().optional(),
})

export type BenchmarkRawMeasurement = z.infer<
  typeof BenchmarkRawMeasurementSchema
>

export const BenchmarkStatisticsSchema = z.object({
  sampleCount: z.number().int().nonnegative(),
  validCount: z.number().int().nonnegative(),
  failureCount: z.number().int().nonnegative(),
  minimumMs: z.number().nonnegative().nullable(),
  maximumMs: z.number().nonnegative().nullable(),
  meanMs: z.number().nonnegative().nullable(),
  medianMs: z.number().nonnegative().nullable(),
  standardDeviationMs: z.number().nonnegative().nullable(),
  p95Ms: z.number().nonnegative().nullable(),
})

export type BenchmarkStatistics = z.infer<typeof BenchmarkStatisticsSchema>

export const BenchmarkVariantPreparationSchema = z.object({
  datasetDurationMs: z.number().nonnegative(),
  setupDurationMs: z.number().nonnegative(),
  setupStatus: z.enum(['success', 'failure']),
})

export type BenchmarkVariantPreparation = z.infer<
  typeof BenchmarkVariantPreparationSchema
>

export const BenchmarkSummarySchema = z.object({
  baseline: BenchmarkStatisticsSchema,
  candidate: BenchmarkStatisticsSchema,
  speedupRatio: z.number().positive().nullable(),
  percentageChange: z.number().nullable(),
  resultMismatchCount: z.number().int().nonnegative(),
  baselinePreparation: BenchmarkVariantPreparationSchema,
  candidatePreparation: BenchmarkVariantPreparationSchema,
  candidateVerifiedImprovement: z.boolean(),
})

export type BenchmarkSummary = z.infer<typeof BenchmarkSummarySchema>

export const BenchmarkRunSchema = z.object({
  id: z.string(),
  config: BenchmarkExperimentConfigSchema,
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  rawMeasurements: z.array(BenchmarkRawMeasurementSchema),
  failures: z.array(BenchmarkFailureSchema),
  summary: BenchmarkSummarySchema,
  plans: z.object({
    baseline: ExecutionPlanSchema.nullable(),
    candidate: ExecutionPlanSchema.nullable(),
  }),
  correctness: CorrectnessReportSchema,
  environment: z.object({
    browser: z.string(),
    userAgent: z.string(),
    hardwareConcurrency: z.number().int().positive().nullable(),
  }),
})

export type BenchmarkRun = z.infer<typeof BenchmarkRunSchema>

export type BenchmarkProgress = {
  phase: 'dataset' | 'setup' | 'warmup' | 'measured' | 'plan' | 'complete'
  variant?: BenchmarkVariant
  completed: number
  total: number
  percent: number
  message: string
}

export type BenchmarkRunOptions = {
  signal?: AbortSignal
  workspaceSnapshot?: WorkspaceSnapshot
  onProgress?(progress: BenchmarkProgress): void
}

export type BenchmarkDatasetConfig = {
  config: DatasetConfig
  fingerprint: string
}
