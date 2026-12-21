import type { DatabaseEngineApi } from '../sql-execution/database/database-engine'
import { parseExecutionPlanQueryResult } from './parser'
import type { ExecutionPlan, PlanCollectionConfig } from './types'

export class ExecutionPlanError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExecutionPlanError'
  }
}

export class ExecutionPlanService {
  private readonly database: DatabaseEngineApi

  constructor(database: DatabaseEngineApi) {
    this.database = database
  }

  async collect(
    sql: string,
    config: PlanCollectionConfig,
    timeoutMs = 30_000,
  ): Promise<ExecutionPlan> {
    if (config.mode === 'analyzed') {
      if (!config.analyzeApproved) {
        throw new ExecutionPlanError(
          'EXPLAIN ANALYZE requires explicit approval.',
        )
      }
      if (isDestructive(sql) && !config.allowDestructiveAnalyze) {
        throw new ExecutionPlanError(
          'Destructive SQL requires allowDestructiveAnalyze approval.',
        )
      }
    }

    const explainSql =
      config.mode === 'analyzed'
        ? `EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`
        : `EXPLAIN (FORMAT JSON) ${sql}`
    const result = await this.database.execute(explainSql, {
      timeoutMs,
      maxRows: 1,
      readOnly: config.mode === 'analyzed' && !config.allowDestructiveAnalyze,
    })
    return parseExecutionPlanQueryResult(result, sql, config.mode)
  }

  async collectPair(
    baselineSql: string,
    candidateSql: string,
    config: PlanCollectionConfig,
    timeoutMs = 30_000,
  ): Promise<{ baseline: ExecutionPlan; candidate: ExecutionPlan }> {
    const baseline = await this.collect(baselineSql, config, timeoutMs)
    const candidate = await this.collect(candidateSql, config, timeoutMs)
    return { baseline, candidate }
  }
}

function isDestructive(sql: string): boolean {
  const withoutComments = sql
    .replace(/--.*$/gm, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  const withoutLiterals = withoutComments
    .replace(/'(?:''|[^'])*'/g, '')
    .replace(/"(?:""|[^"])*"/g, '')
  return /\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|COPY|CALL|DO)\b/i.test(
    withoutLiterals,
  )
}
