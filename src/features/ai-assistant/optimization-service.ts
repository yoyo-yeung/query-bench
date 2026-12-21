import { isSupportedReadOnlyQuery } from '../correctness/correctness-verification-service'
import { OpenRouterClient } from './openrouter-client'
import {
  OptimizationProposalSchema,
  type AIContext,
  type AIRequestOptions,
  type OptimizationProposal,
} from './types'

export class OptimizationProposalError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OptimizationProposalError'
  }
}

export type AcceptedOptimizationProposal = {
  title: string
  candidateSql: string
  setupSql?: string
}

export class OptimizationService {
  private readonly client: OpenRouterClient

  constructor(client: OpenRouterClient) {
    this.client = client
  }

  async requestProposals(
    context: AIContext,
    options: AIRequestOptions,
    signal?: AbortSignal,
  ): Promise<OptimizationProposal[]> {
    const response = await this.client.requestOptimization(
      context,
      options,
      signal,
    )
    return response.proposals.map((proposal) =>
      OptimizationProposalSchema.parse(proposal),
    )
  }

  confirmProposal(
    proposal: OptimizationProposal,
    userConfirmed: boolean,
  ): AcceptedOptimizationProposal {
    if (!userConfirmed) {
      throw new OptimizationProposalError(
        'The optimisation proposal was rejected by the user.',
      )
    }
    const parsed = OptimizationProposalSchema.parse(proposal)
    if (!isSupportedReadOnlyQuery(parsed.candidateSql)) {
      throw new OptimizationProposalError(
        'The candidate SQL is not a supported read-only query.',
      )
    }
    if (parsed.setupSql?.trim() && !isSupportedIndexSetup(parsed.setupSql)) {
      throw new OptimizationProposalError(
        'AI setup SQL must be a single CREATE INDEX statement.',
      )
    }
    return {
      title: parsed.title,
      candidateSql: parsed.candidateSql,
      setupSql: parsed.setupSql,
    }
  }
}

function isSupportedIndexSetup(sql: string): boolean {
  return (
    /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+[^;]+;?$/i.test(sql.trim()) &&
    !/\b(DROP|TRUNCATE|DELETE|UPDATE|INSERT|MERGE|ALTER|CALL|DO|COPY)\b/i.test(
      sql,
    )
  )
}
