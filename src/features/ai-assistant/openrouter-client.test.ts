import { describe, expect, it, vi } from 'vitest'
import {
  OpenRouterAuthenticationError,
  OpenRouterCancelledError,
  OpenRouterClient,
  OpenRouterModelUnavailableError,
  OpenRouterPaidModelError,
  OpenRouterRateLimitError,
  OpenRouterResponseError,
  OpenRouterTimeoutError,
  type FetchImplementation,
} from './openrouter-client'
import type { AIContext } from './types'

const context: AIContext = {
  baselineSql: 'SELECT * FROM products',
  schema: [],
  indexes: [],
  executionPlan: null,
  benchmarkSummary: null,
  correctness: null,
  includeRawRows: false,
}

const modelsResponse = {
  data: [
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      context_length: 200_000,
      pricing: { prompt: '0', completion: '0' },
      supported_parameters: ['structured_outputs'],
      endpoints: ['/api/v1/chat/completions'],
    },
    {
      id: 'paid/model',
      name: 'Paid Model',
      context_length: 100_000,
      pricing: { prompt: '0.001', completion: '0.002' },
      supported_parameters: ['structured_outputs'],
      endpoints: ['/api/v1/chat/completions'],
    },
  ],
}

function jsonResponse(json: unknown, status = 200): Response {
  return new Response(JSON.stringify(json), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function createFetch(chatResponse: Response): FetchImplementation {
  return vi.fn(async (input) => {
    const url = String(input)
    if (url.endsWith('/models')) return jsonResponse(modelsResponse)
    return chatResponse
  })
}

describe('OpenRouterClient', () => {
  it('requests valid structured optimisation proposals', async () => {
    const fetchImpl = createFetch(
      jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                proposals: [
                  {
                    title: 'Add category index',
                    explanation: 'An index may reduce filtering cost.',
                    candidateSql:
                      "SELECT id FROM products WHERE category = 'Hardware'",
                    setupSql:
                      'CREATE INDEX idx_products_category ON products(category)',
                    assumptions: ['Category filtering is selective.'],
                    expectedPerformanceCharacteristics: [
                      'Potentially fewer scanned rows.',
                    ],
                    potentialTradeoffs: ['Index maintenance cost.'],
                  },
                ],
              }),
            },
          },
        ],
      }),
    )
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl,
    })

    const response = await client.requestOptimization(context, {
      model: 'openrouter/free',
      timeoutMs: 30_000,
    })

    expect(response.proposals).toHaveLength(1)
    expect(response.proposals[0].candidateSql).toContain('SELECT')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('rejects invalid structured responses', async () => {
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl: createFetch(
        jsonResponse({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  proposals: [{ title: 'Missing required fields' }],
                }),
              },
            },
          ],
        }),
      ),
    })

    await expect(
      client.requestOptimization(context, {
        model: 'openrouter/free',
        timeoutMs: 30_000,
      }),
    ).rejects.toBeInstanceOf(OpenRouterResponseError)
  })

  it('handles authentication failures without exposing credentials', async () => {
    const client = new OpenRouterClient({
      apiKey: 'secret-test-key',
      fetchImpl: createFetch(jsonResponse({ error: 'bad key' }, 401)),
    })

    let authenticationError: unknown
    try {
      await client.requestOptimization(context, {
        model: 'openrouter/free',
        timeoutMs: 30_000,
      })
    } catch (error) {
      authenticationError = error
    }
    expect(authenticationError).toBeInstanceOf(OpenRouterAuthenticationError)
    expect(
      authenticationError instanceof Error ? authenticationError.message : '',
    ).not.toContain('secret-test-key')
  })

  it('handles rate limits', async () => {
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl: createFetch(jsonResponse({ error: 'limited' }, 429)),
    })

    await expect(
      client.requestOptimization(context, {
        model: 'openrouter/free',
        timeoutMs: 30_000,
      }),
    ).rejects.toBeInstanceOf(OpenRouterRateLimitError)
  })

  it('rejects unavailable and paid models', async () => {
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl: createFetch(jsonResponse({})),
    })

    await expect(
      client.requestOptimization(context, {
        model: 'missing/model',
        timeoutMs: 30_000,
      }),
    ).rejects.toBeInstanceOf(OpenRouterModelUnavailableError)
    await expect(
      client.requestOptimization(context, {
        model: 'paid/model',
        timeoutMs: 30_000,
      }),
    ).rejects.toBeInstanceOf(OpenRouterPaidModelError)
  })

  it('does not contact OpenRouter when the request is already cancelled', async () => {
    const controller = new AbortController()
    controller.abort()
    const fetchImpl = createFetch(jsonResponse({}))
    const client = new OpenRouterClient({ apiKey: 'test-key', fetchImpl })
    await expect(
      client.requestOptimization(
        context,
        {
          model: 'openrouter/free',
          timeoutMs: 30_000,
        },
        controller.signal,
      ),
    ).rejects.toBeInstanceOf(OpenRouterCancelledError)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('supports request cancellation', async () => {
    const controller = new AbortController()
    const fetchImpl: FetchImplementation = vi.fn(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/models')) return jsonResponse(modelsResponse)
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
    })
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl,
    })
    const request = client.requestOptimization(
      context,
      { model: 'openrouter/free', timeoutMs: 30_000 },
      controller.signal,
    )

    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2))
    controller.abort()

    await expect(request).rejects.toBeInstanceOf(OpenRouterCancelledError)
  })

  it('handles request timeouts', async () => {
    const fetchImpl: FetchImplementation = vi.fn(async (input, init) => {
      const url = String(input)
      if (url.endsWith('/models')) return jsonResponse(modelsResponse)
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new DOMException('Aborted', 'AbortError')),
        )
      })
    })
    const client = new OpenRouterClient({
      apiKey: 'test-key',
      fetchImpl,
    })

    await expect(
      client.requestOptimization(context, {
        model: 'openrouter/free',
        timeoutMs: 1_000,
      }),
    ).rejects.toBeInstanceOf(OpenRouterTimeoutError)
  })
})
