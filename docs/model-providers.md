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

## Free Nemotron

There are two ways to offer Nemotron for free:

1. **People bring their own NVIDIA key.** Anyone can create a free key at
   build.nvidia.com (it signs them up for the NVIDIA Developer Program). The
   key works on `https://integrate.api.nvidia.com/v1`, rate limited per
   minute. NVIDIA's trial terms allow testing and evaluation, not production
   use; production use of NIM needs an NVIDIA AI Enterprise licence or
   self-hosting the open weights.
2. **The server offers it as the free starter model.** Set
   `DEMO_OPENROUTER_API_KEY` and people can use
   `openrouter:nvidia/nemotron-3-super-120b-a12b:free` (and any other
   OpenRouter `:free` model) within the usual free-token allowance. This is
   the option to use on a public deployment. `DEMO_NVIDIA_API_KEY` does the
   same with NVIDIA's own endpoint and is meant for development and demos.

Free endpoints may log prompts. Groundly sends passages from people's
documents to the model, so say so to users before making a free model the
default on a public deployment.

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
