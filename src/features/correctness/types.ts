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

export const ResultComparisonModeSchema = z.enum(['ordered', 'multiset'])
export type ResultComparisonMode = z.infer<typeof ResultComparisonModeSchema>

export const ResultComparisonConfigSchema = z.object({
  mode: ResultComparisonModeSchema,
  floatingTolerance: z.number().min(0).max(1),
})
export type ResultComparisonConfig = z.infer<
  typeof ResultComparisonConfigSchema
>

export const ColumnDifferenceSchema = z.object({
  column: z.string(),
  baselineDataTypeId: z.number().int().optional(),
  candidateDataTypeId: z.number().int().optional(),
  reason: z.enum(['missing', 'unexpected', 'type-mismatch']),
})
export type ColumnDifference = z.infer<typeof ColumnDifferenceSchema>

export const ValueDifferenceSchema = z.object({
  column: z.string(),
  baselineValue: z.unknown(),
  candidateValue: z.unknown(),
  baselineType: z.string(),
  candidateType: z.string(),
})
export type ValueDifference = z.infer<typeof ValueDifferenceSchema>

export const RowDifferenceSchema = z.object({
  kind: z.enum(['missing', 'unexpected', 'differing']),
  baselineIndex: z.number().int().nonnegative().optional(),
  candidateIndex: z.number().int().nonnegative().optional(),
  baselineRow: z.record(z.string(), z.unknown()).optional(),
  candidateRow: z.record(z.string(), z.unknown()).optional(),
  valueDifferences: z.array(ValueDifferenceSchema),
})
export type RowDifference = z.infer<typeof RowDifferenceSchema>

export const ResultComparisonStatusSchema = z.enum([
  'equivalent',
  'different',
  'incompatible-schema',
  'inconclusive',
])
export type ResultComparisonStatus = z.infer<
  typeof ResultComparisonStatusSchema
>

export const ResultComparisonReportSchema = z.object({
  status: ResultComparisonStatusSchema,
  mode: ResultComparisonModeSchema,
  floatingTolerance: z.number().nonnegative(),
  baselineRowCount: z.number().int().nonnegative(),
  candidateRowCount: z.number().int().nonnegative(),
  rowCountDifference: z.number().int(),
  columnCompatible: z.boolean(),
  columnDifferences: z.array(ColumnDifferenceSchema),
  missingRows: z.array(RowDifferenceSchema),
  unexpectedRows: z.array(RowDifferenceSchema),
  differingRows: z.array(RowDifferenceSchema),
  inconclusiveReason: z.string().optional(),
})
export type ResultComparisonReport = z.infer<
  typeof ResultComparisonReportSchema
>

export const CorrectnessScenarioSchema = z.enum([
  'original',
  'empty',
  'small',
  'duplicates',
  'null-values',
  'skewed',
  'seed-variation',
])
export type CorrectnessScenario = z.infer<typeof CorrectnessScenarioSchema>

export const CorrectnessTestCaseSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    scenario: CorrectnessScenarioSchema,
    datasetConfig: DatasetConfigSchema,
    datasetFingerprint: z
      .string()
      .regex(/^(dset-[0-9a-f]{8}|snapshot-[0-9a-f]{64})$/),
    workspaceSnapshot: WorkspaceSnapshotMetadataSchema.optional(),
  })
  .superRefine((testCase, context) => {
    if (
      testCase.datasetFingerprint !==
      (testCase.workspaceSnapshot?.fingerprint ??
        calculateDatasetFingerprint(testCase.datasetConfig))
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'The test case dataset fingerprint does not match the dataset configuration.',
        path: ['datasetFingerprint'],
      })
    }
  })
export type CorrectnessTestCase = z.infer<typeof CorrectnessTestCaseSchema>

export const CorrectnessConfigSchema = z.object({
  enabled: z.boolean(),
  comparison: ResultComparisonConfigSchema,
  testCases: z.array(CorrectnessTestCaseSchema),
})
export type CorrectnessConfig = z.infer<typeof CorrectnessConfigSchema>

export const CorrectnessCaseStatusSchema = z.enum([
  'passed',
  'different',
  'incompatible-schema',
  'query-failure',
  'inconclusive',
  'unsupported',
])
export type CorrectnessCaseStatus = z.infer<typeof CorrectnessCaseStatusSchema>

export const CorrectnessCaseReportSchema = z.object({
  testCase: CorrectnessTestCaseSchema,
  status: CorrectnessCaseStatusSchema,
  executedAt: z.string().datetime(),
  comparison: ResultComparisonReportSchema.nullable(),
  baselineError: z.string().optional(),
  candidateError: z.string().optional(),
  reason: z.string().optional(),
})
export type CorrectnessCaseReport = z.infer<typeof CorrectnessCaseReportSchema>

export const CorrectnessReportStatusSchema = z.enum([
  'passed',
  'failed',
  'inconclusive',
  'unsupported',
  'not-configured',
])
export type CorrectnessReportStatus = z.infer<
  typeof CorrectnessReportStatusSchema
>

export const CorrectnessReportSchema = z.object({
  status: CorrectnessReportStatusSchema,
  configuredTestCount: z.number().int().nonnegative(),
  passedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  inconclusiveCount: z.number().int().nonnegative(),
  unsupportedCount: z.number().int().nonnegative(),
  testCases: z.array(CorrectnessCaseReportSchema),
  completedAt: z.string().datetime(),
  limitation: z.string(),
})
export type CorrectnessReport = z.infer<typeof CorrectnessReportSchema>

export type CorrectnessVerificationOptions = {
  signal?: AbortSignal
  timeoutMs?: number
  workspaceSnapshot?: WorkspaceSnapshot
  onProgress?(completed: number, total: number, label: string): void
}

export function createDefaultCorrectnessConfig(
  datasetConfig: DatasetConfig,
): CorrectnessConfig {
  const createCase = (
    scenario: CorrectnessScenario,
    label: string,
    config: DatasetConfig,
  ): CorrectnessTestCase => ({
    id: `${scenario}-${config.seed}-${config.recordCount}`,
    label,
    scenario,
    datasetConfig: config,
    datasetFingerprint: calculateDatasetFingerprint(config),
  })

  const seed = datasetConfig.seed
  const nextSeed = (offset: number) => (seed + offset) % 4_294_967_296

  return {
    enabled: true,
    comparison: {
      mode: 'multiset',
      floatingTolerance: 0,
    },
    testCases: [
      createCase('original', 'Original generated dataset', datasetConfig),
      createCase('empty', 'Empty dataset', {
        ...datasetConfig,
        recordCount: 1,
      }),
      createCase('small', 'Small dataset', {
        ...datasetConfig,
        recordCount: 10,
      }),
      createCase('duplicates', 'Duplicate-value dataset', {
        ...datasetConfig,
        cardinality: 1,
      }),
      datasetConfig.template === 'inventory'
        ? createCase('null-values', 'NULL-value inventory dataset', {
            ...datasetConfig,
            seed: nextSeed(3),
          })
        : createCase(
            'seed-variation',
            'Additional seed (schema has no nullable columns)',
            {
              ...datasetConfig,
              seed: nextSeed(3),
            },
          ),
      createCase('skewed', 'Skewed distribution', {
        ...datasetConfig,
        distribution: 'skewed',
        skewStrength: 0.8,
      }),
      createCase('seed-variation', 'Seed variation 1', {
        ...datasetConfig,
        seed: nextSeed(1),
      }),
      createCase('seed-variation', 'Seed variation 2', {
        ...datasetConfig,
        seed: nextSeed(2),
      }),
    ],
  }
}
