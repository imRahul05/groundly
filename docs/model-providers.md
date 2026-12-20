# Model providers

Groundly answers with any of these. Every call goes through a Vercel AI SDK
provider package, so Groundly keeps no API client of its own.

| Provider | Package | Key from |
| --- | --- | --- |
| Google Gemini, Anthropic Claude, OpenAI | `@ai-sdk/google`, `@ai-sdk/anthropic`, `@ai-sdk/openai` | (built in, unchanged) |
| NVIDIA (Nemotron and other open models) | `@ai-sdk/openai-compatible` | build.nvidia.com |
| DeepSeek | `@ai-sdk/deepseek` | platform.deepseek.com |
| Moonshot Kimi | `@ai-sdk/moonshotai` | platform.moonshot.ai |
| Alibaba Qwen (Model Studio, international) | `@ai-sdk/alibaba` | modelstudio.console.alibabacloud.com |
| Z.ai GLM, Groq, Together AI, Fireworks, Mistral, xAI | `@ai-sdk/openai-compatible` | each provider's console |
| OpenRouter (hundreds of models, one key) | `@ai-sdk/openai-compatible` | openrouter.ai |
| Self-hosted (Ollama, vLLM, LM Studio, LiteLLM) | `@ai-sdk/openai-compatible` | set by the operator |

DeepSeek, Kimi and Qwen use their dedicated AI SDK packages because those
handle each lab's thinking switches and fixed sampling. Everything else speaks
the Chat Completions format, so one package covers it.

## How a model is chosen

- Built-in models keep their ids (`gemini-4-hydrogen`, `claude-opus-5-5`, …).
- Every other model is `provider:model`, for example
  `nvidia:nvidia/nemotron-3-super-120b-a12b`, `deepseek:deepseek-v4-flash`,
  `openrouter:moonshotai/kimi-k3`. The same ids work in `/v1/ask` and the MCP
  `ask` tool.
- Each provider's preset in `packages/shared/src/providers.ts` lists a few
  featured models. The picker also reads the provider's live `/models` list
  (`GET /api/keys/:provider/models`), and accepts any model id typed by hand,
  so new models need no code change.
- Reasoning: DeepSeek and Kimi get Groundly's reasoning picker, mapped by their
  packages. For Chat Completions hosts Groundly sends no `reasoning_effort`
  (hosts disagree on it); a model that thinks still streams its reasoning.
- Prices: only built-in models have list prices in `pricing.ts`. Answers from
  other providers show tokens but no cost estimate.
- Embeddings for uploads still come from Google or OpenAI (or the free starter
  key). A workspace with only, say, a DeepSeek key can chat about documents
  that are already indexed but needs one of those keys to index new ones.

## NVIDIA Build (Nemotron & NVIDIA-hosted endpoints)

Groundly connects to NVIDIA's OpenAI-compatible API at `https://integrate.api.nvidia.com/v1` via `@ai-sdk/openai-compatible` using the `nvidia:<model>` ID format.

### Setup (BYOK)

1. Create a free NVIDIA Developer account and generate an API key (`nvapi-...`) at [build.nvidia.com](https://build.nvidia.com/).
2. In Groundly, open **Settings → API keys → NVIDIA**, paste your key, and click **Test and save** (keys are encrypted with AES-256-GCM on the backend and never returned to the browser).
3. Select any verified NVIDIA model from the model picker. Groundly's existing **50K-token Gemini starter allowance** remains unchanged and independent of NVIDIA's own rate limits.

### Verified NVIDIA-owned chat & reasoning models (verified 2026-12-20)

| Groundly Model ID | Display Name | Endpoint Status | Context | Modalities | Capabilities |
| --- | --- | --- | --- | --- | --- |
| `nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b` | Nemotron 3.5 Super VL | NVIDIA Free Endpoint (BYOK) | 1M | Text, Image, Video → Text | Reasoning, Tool Calling, Structured Output, Streaming |
| `nvidia:nvidia/nemotron-3.5-bolt-e4b` | Nemotron 3.5 Bolt | NVIDIA Free Endpoint (BYOK) | 64K | Text → Text | Reasoning, Tool Calling, Structured Output, Streaming |
| `nvidia:nvidia/nemotron-3.5-lightning-30b-a3b` | Nemotron 3.5 Lightning | NVIDIA Free Endpoint (BYOK) | 1M | Text → Text | Reasoning, Tool Calling, Structured Output, Streaming |
| `nvidia:nvidia/nemotron-3-ultra-550b-a55b` | Nemotron 3 Ultra | NVIDIA Free Endpoint (BYOK) | 1M | Text → Text | Reasoning, Tool Calling, Structured Output, Streaming |

### Specialised NVIDIA endpoints (excluded from the chat selector)

The live catalogue on `integrate.api.nvidia.com/v1/models` also includes specialised NVIDIA-owned models that Groundly intentionally filters out of the normal document-chat picker:

- **Decision / routing:** `nvidia/nemotron-3.5-decision-8b` (structured classification/scoring, not general chat)
- **Embeddings:** `nvidia/nemotron-3.5-embed-1b`, `nvidia/nemotron-3.5-embed-8b`, `nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1`, `nvidia/llama-3.2-nv-embedqa-1b-v1`, `nvidia/nv-embedqa-mistral-7b-v2`, `nvidia/embed-qa-4`, `nvidia/nvclip` (Groundly indexes documents into a fixed 1536-dim pgvector store via Google or OpenAI)
- **Safety & moderation:** `nvidia/llama-3.1-nemotron-safety-guard-8b-v3`, `nvidia/llama-3.1-nemoguard-8b-topic-control`
- **Translation & domain vision:** `nvidia/riva-translate-4b-instruct-v2`, `nvidia/cosmos-reason2-8b`, `nvidia/ai-synthetic-video-detector`, `nvidia/ising-calibration-1.5-31b`

Third-party open models hosted on NVIDIA Build (e.g. `qwen/qwen4-35b-a3b`, `moonshotai/kimi-k3.1-pro`) remain browsable in the live model picker when an NVIDIA key is configured, while downloadable open-weight models are distinct from hosted Free Endpoints and require self-hosting (`SELF_HOSTED_LLM_BASE_URL`).

### Terms, rate limits & data privacy

- **Trial terms (non-production):** NVIDIA Free Endpoints on `build.nvidia.com` are governed by the [NVIDIA API Trial Terms of Service](https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf) — they are intended for developer evaluation and prototyping, are rate-limited per account, and their availability or pricing can change. Production use requires a paid partner endpoint or self-hosted NIM containers under an NVIDIA AI Enterprise licence.
- **No shared public NVIDIA key:** Do not set `DEMO_NVIDIA_API_KEY` on a public production deployment unless your NVIDIA licence explicitly permits shared redistribution. For public free Nemotron demos, use `DEMO_OPENROUTER_API_KEY` with OpenRouter `:free` models instead.
- **Document data handling:** When you select an NVIDIA-hosted model, Groundly sends your question and the retrieved document passages to `https://integrate.api.nvidia.com/v1/chat/completions`. Review NVIDIA's privacy and trial terms before using free hosted endpoints with confidential documents.

## Self-hosted models

Set `SELF_HOSTED_LLM_BASE_URL` (for example `http://localhost:11434/v1` for
Ollama) and, if the server needs one, `SELF_HOSTED_LLM_API_KEY`. Every user
then sees a "Self-hosted" group with the server's models. Users cannot set this
address themselves, so the API only ever calls addresses its operator chose.

## Adding another provider

Add an id to `EXTRA_LLM_PROVIDERS` in `constants.ts` and a preset to
`PROVIDER_PRESETS`. If the provider has its own AI SDK package with quirks
worth handling, add an adapter in `apps/api/src/services/extra-providers.ts`;
otherwise `openai-compatible` needs only the base URL.
