import { z } from 'zod'

export const ExecutionPlanModeSchema = z.enum(['estimated', 'analyzed'])
export type ExecutionPlanMode = z.infer<typeof ExecutionPlanModeSchema>

export const PlanCollectionConfigSchema = z.object({
  mode: ExecutionPlanModeSchema,
  analyzeApproved: z.boolean(),
  allowDestructiveAnalyze: z.boolean(),
})
export type PlanCollectionConfig = z.infer<typeof PlanCollectionConfigSchema>

export const PlanBufferStatsSchema = z.object({
  sharedHitBlocks: z.number().int().nonnegative().optional(),
  sharedReadBlocks: z.number().int().nonnegative().optional(),
  sharedDirtiedBlocks: z.number().int().nonnegative().optional(),
  sharedWrittenBlocks: z.number().int().nonnegative().optional(),
  localHitBlocks: z.number().int().nonnegative().optional(),
  localReadBlocks: z.number().int().nonnegative().optional(),
  localDirtiedBlocks: z.number().int().nonnegative().optional(),
  localWrittenBlocks: z.number().int().nonnegative().optional(),
  tempReadBlocks: z.number().int().nonnegative().optional(),
  tempWrittenBlocks: z.number().int().nonnegative().optional(),
  ioReadTimeMs: z.number().nonnegative().optional(),
  ioWriteTimeMs: z.number().nonnegative().optional(),
})
export type PlanBufferStats = z.infer<typeof PlanBufferStatsSchema>

export const ExecutionPlanNodeSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  childIds: z.array(z.string()),
  operation: z.string(),
  relationName: z.string().optional(),
  indexName: z.string().optional(),
  estimatedStartupCost: z.number().nonnegative().optional(),
  estimatedTotalCost: z.number().nonnegative().optional(),
  estimatedRows: z.number().nonnegative().optional(),
  estimatedWidth: z.number().int().nonnegative().optional(),
  actualStartupTimeMs: z.number().nonnegative().optional(),
  actualTotalTimeMs: z.number().nonnegative().optional(),
  actualRows: z.number().nonnegative().optional(),
  actualLoops: z.number().int().positive().optional(),
  filter: z.string().optional(),
  joinCondition: z.string().optional(),
  indexCondition: z.string().optional(),
  bufferStats: PlanBufferStatsSchema.optional(),
  raw: z.unknown(),
})
export type ExecutionPlanNode = z.infer<typeof ExecutionPlanNodeSchema>

export const ExecutionPlanSchema = z.object({
  id: z.string(),
  mode: ExecutionPlanModeSchema,
  query: z.string(),
  createdAt: z.string().datetime(),
  root: ExecutionPlanNodeSchema,
  nodes: z.array(ExecutionPlanNodeSchema),
  planningTimeMs: z.number().nonnegative().optional(),
  executionTimeMs: z.number().nonnegative().optional(),
  rawJson: z.unknown(),
})
export type ExecutionPlan = z.infer<typeof ExecutionPlanSchema>

export const PlanFindingSchema = z.object({
  rule: z.enum([
    'sequential-scan',
    'index-scan',
    'row-estimate-difference',
    'expensive-sort',
    'nested-loop',
    'high-cost',
    'plan-change',
  ]),
  severity: z.enum(['info', 'warning']),
  title: z.string(),
  description: z.string(),
  nodeId: z.string().optional(),
  operation: z.string().optional(),
})
export type PlanFinding = z.infer<typeof PlanFindingSchema>

export const PlanComparisonSchema = z.object({
  baselineOperationCounts: z.record(z.string(), z.number()),
  candidateOperationCounts: z.record(z.string(), z.number()),
  addedOperations: z.array(z.string()),
  removedOperations: z.array(z.string()),
  baselineRootCost: z.number().nonnegative().nullable(),
  candidateRootCost: z.number().nonnegative().nullable(),
  rootCostChangePercent: z.number().nullable(),
  baselineRootRows: z.number().nonnegative().nullable(),
  candidateRootRows: z.number().nonnegative().nullable(),
  rootRowsChangePercent: z.number().nullable(),
  findings: z.array(PlanFindingSchema),
})
export type PlanComparison = z.infer<typeof PlanComparisonSchema>
