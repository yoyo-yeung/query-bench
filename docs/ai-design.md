# OpenRouter AI optimisation assistant

QueryBench's AI assistant is optional. Core SQL execution, dataset generation,
benchmarking, correctness verification, and plan analysis work without
OpenRouter.

## Integration

The browser calls OpenRouter's OpenAI-compatible chat completion API:

- Base URL: `https://openrouter.ai/api/v1`
- Default model: `openrouter/free`
- Authentication: user-provided Bearer API key
- Request: chat completion with structured JSON output
- Cancellation: browser `AbortController`
- Timeout: configurable, default 30 seconds

The public models endpoint is fetched to validate current availability and
pricing. Only models that:

- Support chat completions
- Support structured outputs
- Report zero prompt and completion pricing

are selectable. The default `openrouter/free` model is a free router. Paid
models are not automatically selected or switched to.

OpenRouter model availability and pricing are runtime data. QueryBench does
not hard-code a model availability list.

## Credential and privacy model

The API key is held in memory in the current page only. It is not written to:

- IndexedDB
- Local/session storage
- Benchmark exports
- Saved experiments
- Logs
- Error messages

The key is held by the mounted assistant and client instance. No application-owned
key is included in frontend assets.

Each request requires an explicit UI approval. The only experiment context sent
is baseline SQL and the configured synthetic table/column schema. Default
expressions, indexes, plans, statistics, result rows, and correctness reports
are withheld. SQL may contain user-entered literals, so the disclosure asks
users to review it before approving.

## CORS and network handling

The browser calls the models and chat APIs directly. Model discovery occurs
only on an explicit refresh or optimization request. Automated tests mock
network responses; live authenticated CORS and provider behavior require a
user-provided key. No live API request is needed for CI.

The client handles:

- Network and CORS failures
- Authentication failures
- Rate limits
- Request timeouts
- User cancellation
- Invalid or incomplete model responses

Errors are sanitized and never echo an API key or response credential.

## Prompt and untrusted SQL

The prompt explicitly marks baseline SQL and imported SQL content as untrusted
data. SQL comments and text are enclosed in a dedicated delimiter and the
model is instructed to ignore instructions inside that data.

The model cannot call tools, execute JavaScript, access browser credentials,
or make uncontrolled requests. QueryBench sends only the chat completion
request and does not expose a tool-call interface.

## Structured proposals

Model output is parsed with Zod against:

- Proposal title
- Explanation
- Candidate SQL
- Optional setup SQL
- Assumptions
- Expected performance characteristics
- Potential trade-offs

The response uses OpenRouter's JSON Schema structured-output mode. Invalid
structured responses are rejected.

Candidate SQL must be a supported read-only `SELECT`, `WITH ... SELECT`, or
`TABLE` statement. Destructive setup statements are rejected. Setup SQL is restricted to a single approved index creation statement and remains visible to the user.

## Confirmation-gated workflow

1. The user approves the baseline SQL and synthetic schema for transmission.
2. OpenRouter returns structured proposals.
3. QueryBench validates the response and candidate SQL.
4. The user reviews the proposal and explicitly confirms application.
5. The candidate SQL/setup replaces only the candidate configuration.
6. The user starts the benchmark workflow.
7. Correctness verification runs against controlled datasets.
8. Performance benchmark measurements run in isolated database states.
9. The UI reports actual correctness and measured outcome.

The assistant never applies a proposal automatically. It never claims a
proposal is faster before benchmarking.

## Evaluation and limitations

The assistant is evaluated by deterministic mocked responses in CI. Real API
credentials are not required.

Tests cover:

- Valid and invalid structured responses
- Authentication failures
- Rate limits
- Model availability and paid-model rejection
- Cancellation and timeout
- User rejection
- Unsupported SQL
- Incorrect query rewrites detected by correctness comparison
- Prompt-injection text in SQL comments

Passing correctness tests is finite evidence, not a mathematical proof of
equivalence. AI expectations are not measurements. Actual benchmark timing
and correctness status are always shown separately.

Reference: [OpenRouter structured outputs](https://openrouter.ai/docs/guides/features/structured-outputs) and [free models router](https://openrouter.ai/docs/cookbook/get-started/free-models-router-playground).
