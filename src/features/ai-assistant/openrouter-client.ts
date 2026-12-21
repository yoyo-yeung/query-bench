import {
  AIRequestOptionsSchema,
  OpenRouterModelsResponseSchema,
  OptimizationResponseSchema,
  OPTIMIZATION_RESPONSE_JSON_SCHEMA,
  type AIContext,
  type AIRequestOptions,
  type OpenRouterModel,
  type OptimizationResponse,
} from './types'
import { buildOptimizationPrompt } from './prompt'

export type FetchImplementation = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

export type OpenRouterClientOptions = {
  apiKey?: string
  baseUrl?: string
  fetchImpl?: FetchImplementation
}

export class OpenRouterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OpenRouterError'
  }
}

export class OpenRouterAuthenticationError extends OpenRouterError {
  constructor() {
    super('OpenRouter authentication failed. Check your user-provided API key.')
    this.name = 'OpenRouterAuthenticationError'
  }
}

export class OpenRouterRateLimitError extends OpenRouterError {
  constructor() {
    super('OpenRouter rate limit reached. Retry later.')
    this.name = 'OpenRouterRateLimitError'
  }
}

export class OpenRouterTimeoutError extends OpenRouterError {
  constructor() {
    super('The OpenRouter request timed out.')
    this.name = 'OpenRouterTimeoutError'
  }
}

export class OpenRouterCancelledError extends OpenRouterError {
  constructor() {
    super('The OpenRouter request was cancelled.')
    this.name = 'OpenRouterCancelledError'
  }
}

export class OpenRouterModelUnavailableError extends OpenRouterError {
  constructor(model: string) {
    super(`The selected OpenRouter model is unavailable: ${model}`)
    this.name = 'OpenRouterModelUnavailableError'
  }
}

export class OpenRouterPaidModelError extends OpenRouterError {
  constructor(model: string) {
    super(`The selected model is not free: ${model}`)
    this.name = 'OpenRouterPaidModelError'
  }
}

export class OpenRouterResponseError extends OpenRouterError {
  constructor(message = 'OpenRouter returned an invalid response.') {
    super(message)
    this.name = 'OpenRouterResponseError'
  }
}

export class OpenRouterClient {
  private apiKey: string | null
  private readonly baseUrl: string
  private readonly fetchImpl: FetchImplementation

  constructor(options: OpenRouterClientOptions = {}) {
    this.apiKey = options.apiKey?.trim() || null
    this.baseUrl = (options.baseUrl ?? 'https://openrouter.ai/api/v1').replace(
      /\/$/,
      '',
    )
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis)
  }

  setApiKey(apiKey: string): void {
    this.apiKey = apiKey.trim() || null
  }

  clearApiKey(): void {
    this.apiKey = null
  }

  async listAvailableModels(signal?: AbortSignal): Promise<OpenRouterModel[]> {
    const models = await this.fetchModels(
      AbortSignal.any([
        AbortSignal.timeout(30_000),
        ...(signal ? [signal] : []),
      ]),
    )
    return models.filter(isCompatibleFreeModel)
  }

  private async fetchModels(signal?: AbortSignal): Promise<OpenRouterModel[]> {
    const response = await this.fetchWithHandling(
      `${this.baseUrl}/models`,
      { method: 'GET', signal },
      false,
    )
    let json: unknown
    try {
      json = await response.json()
    } catch {
      throw new OpenRouterResponseError()
    }
    const parsed = OpenRouterModelsResponseSchema.safeParse(json)
    if (!parsed.success) {
      throw new OpenRouterResponseError(
        'OpenRouter model availability returned an invalid response.',
      )
    }
    return parsed.data.data
  }

  async requestOptimization(
    context: AIContext,
    input: AIRequestOptions,
    signal?: AbortSignal,
  ): Promise<OptimizationResponse> {
    const options = AIRequestOptionsSchema.parse(input)
    if (!this.apiKey) throw new OpenRouterAuthenticationError()

    const prompt = buildOptimizationPrompt(context)
    const requestController = new AbortController()
    let timedOut = false
    const timeout = setTimeout(() => {
      timedOut = true
      requestController.abort()
    }, options.timeoutMs)
    const abort = () => requestController.abort()
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()

    try {
      if (requestController.signal.aborted) throw new OpenRouterCancelledError()
      await this.validateModel(options.model, requestController.signal)
      if (requestController.signal.aborted) throw new OpenRouterCancelledError()
      const response = await this.fetchWithHandling(
        `${this.baseUrl}/chat/completions`,
        {
          method: 'POST',
          signal: requestController.signal,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: options.model,
            temperature: 0,
            provider: {
              require_parameters: true,
              max_price: { prompt: 0, completion: 0 },
            },
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'querybench_optimization_proposals',
                strict: true,
                schema: OPTIMIZATION_RESPONSE_JSON_SCHEMA,
              },
            },
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
          }),
        },
        true,
      )
      let json: unknown
      try {
        json = await response.json()
      } catch {
        throw new OpenRouterResponseError('OpenRouter returned invalid JSON.')
      }
      const content = getChatContent(json)
      let parsedContent: unknown
      try {
        parsedContent = JSON.parse(content)
      } catch {
        throw new OpenRouterResponseError(
          'OpenRouter returned content that was not valid JSON.',
        )
      }
      const parsed = OptimizationResponseSchema.safeParse(parsedContent)
      if (!parsed.success) {
        throw new OpenRouterResponseError(
          'OpenRouter returned an invalid optimisation proposal.',
        )
      }
      return parsed.data
    } catch (error) {
      if (signal?.aborted) throw new OpenRouterCancelledError()
      if (timedOut) throw new OpenRouterTimeoutError()
      if (error instanceof OpenRouterError) throw error
      throw new OpenRouterError(
        'OpenRouter could not be reached. Check network and CORS settings.',
      )
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
  }

  private async validateModel(
    model: string,
    signal?: AbortSignal,
  ): Promise<void> {
    const models = await this.fetchModels(signal)
    const selected = models.find((candidate) => candidate.id === model)
    if (!selected) {
      throw new OpenRouterModelUnavailableError(model)
    }
    if (
      Number(selected.pricing.prompt) !== 0 ||
      Number(selected.pricing.completion) !== 0
    ) {
      throw new OpenRouterPaidModelError(model)
    }
    if (!isCompatibleFreeModel(selected)) {
      throw new OpenRouterModelUnavailableError(model)
    }
  }

  private async fetchWithHandling(
    url: string,
    init: RequestInit,
    authenticated: boolean,
  ): Promise<Response> {
    let response: Response
    try {
      response = await this.fetchImpl(url, init)
    } catch (error) {
      if (init.signal?.aborted) throw new OpenRouterCancelledError()
      if (error instanceof Error && error.name === 'AbortError') {
        throw new OpenRouterCancelledError()
      }
      throw new OpenRouterError(
        'OpenRouter could not be reached. Check network and CORS settings.',
      )
    }

    if (response.ok) return response
    if (authenticated && (response.status === 401 || response.status === 403)) {
      throw new OpenRouterAuthenticationError()
    }
    if (response.status === 429) throw new OpenRouterRateLimitError()
    if (response.status === 408 || response.status === 504) {
      throw new OpenRouterTimeoutError()
    }
    throw new OpenRouterError(
      `OpenRouter request failed with HTTP ${response.status}.`,
    )
  }
}

function isCompatibleFreeModel(model: OpenRouterModel): boolean {
  const supported = model.supported_parameters ?? []
  const endpoints = model.endpoints ?? []
  return (
    Number(model.pricing.prompt) === 0 &&
    Number(model.pricing.completion) === 0 &&
    supported.includes('structured_outputs') &&
    (endpoints.length === 0 || endpoints.includes('/api/v1/chat/completions'))
  )
}

function getChatContent(json: unknown): string {
  if (
    typeof json !== 'object' ||
    json === null ||
    !('choices' in json) ||
    !Array.isArray(json.choices) ||
    json.choices.length === 0
  ) {
    throw new OpenRouterResponseError()
  }
  const choice = json.choices[0]
  if (
    typeof choice !== 'object' ||
    choice === null ||
    !('message' in choice) ||
    typeof choice.message !== 'object' ||
    choice.message === null ||
    !('content' in choice.message) ||
    typeof choice.message.content !== 'string'
  ) {
    throw new OpenRouterResponseError()
  }
  return choice.message.content
}
