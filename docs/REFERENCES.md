# References

These references were checked while preparing the project docs on 2026-04-24 and updated for the corporate production MVP on 2026-06-15.

## Local Runtime

- Ollama chat API: [https://docs.ollama.com/api/chat](https://docs.ollama.com/api/chat)
- Ollama `qwen3.5:4b` model page: [https://www.ollama.com/library/qwen3.5%3A4b](https://www.ollama.com/library/qwen3.5%3A4b)

## ASR And Diarization

- faster-whisper repository: [https://github.com/SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper)
- OpenAI Whisper model card: [https://github.com/openai/whisper/blob/main/model-card.md](https://github.com/openai/whisper/blob/main/model-card.md)
- Hugging Face `openai/whisper-large-v3-turbo`: [https://hf.co/openai/whisper-large-v3-turbo](https://hf.co/openai/whisper-large-v3-turbo)
- Hugging Face `Systran/faster-whisper-large-v3`: [https://hf.co/Systran/faster-whisper-large-v3](https://hf.co/Systran/faster-whisper-large-v3)
- Hugging Face `deepdml/faster-whisper-large-v3-turbo-ct2`: [https://hf.co/deepdml/faster-whisper-large-v3-turbo-ct2](https://hf.co/deepdml/faster-whisper-large-v3-turbo-ct2)
- pyannote speaker diarization 3.1: [https://huggingface.co/pyannote/speaker-diarization-3.1](https://huggingface.co/pyannote/speaker-diarization-3.1)
- pyannote Community-1 speaker diarization: [https://huggingface.co/pyannote/speaker-diarization-community-1](https://huggingface.co/pyannote/speaker-diarization-community-1)
- pyannote.audio on PyPI: [https://pypi.org/project/pyannote.audio/](https://pypi.org/project/pyannote.audio/)

## Service Bus And TypeScript Runtime

- Redis Streams introduction: [https://redis.io/docs/latest/develop/data-types/streams/](https://redis.io/docs/latest/develop/data-types/streams/)
- Redis consumer groups (`XREADGROUP`, `XACK`, `XAUTOCLAIM`, `XPENDING`): [https://redis.io/docs/latest/commands/xautoclaim/](https://redis.io/docs/latest/commands/xautoclaim/)
- Redis pub/sub: [https://redis.io/docs/latest/develop/interact/pubsub/](https://redis.io/docs/latest/develop/interact/pubsub/)
- `node-redis` Streams + pub/sub client: [https://github.com/redis/node-redis](https://github.com/redis/node-redis)
- Fastify: [https://fastify.dev/docs/latest/](https://fastify.dev/docs/latest/)
- `pg` / node-postgres: [https://node-postgres.com/](https://node-postgres.com/)
- whisper.cpp (the rejected Node ASR option): [https://github.com/ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)

## Next.js

- Next.js Route Handlers: [https://nextjs.org/docs/app/getting-started/route-handlers](https://nextjs.org/docs/app/getting-started/route-handlers)
- Next.js Multi-Zones: [https://nextjs.org/docs/app/guides/multi-zones](https://nextjs.org/docs/app/guides/multi-zones)

## Auth And Portal Integration

- Auth.js / NextAuth Keycloak provider: [https://next-auth.js.org/providers/keycloak](https://next-auth.js.org/providers/keycloak)
- Auth.js OAuth provider configuration: [https://authjs.dev/guides/configuring-oauth-providers](https://authjs.dev/guides/configuring-oauth-providers)
- Keycloak OIDC endpoints: [https://www.keycloak.org/securing-apps/oidc-layers](https://www.keycloak.org/securing-apps/oidc-layers)
- Keycloak JavaScript adapter notes for public browser clients: [https://www.keycloak.org/securing-apps/javascript-adapter](https://www.keycloak.org/securing-apps/javascript-adapter)
- TanStack Start overview: [https://tanstack.com/start/latest](https://tanstack.com/start/latest)

## Workflow Libraries

- LangGraph overview: [https://docs.langchain.com/oss/python/langgraph/overview](https://docs.langchain.com/oss/python/langgraph/overview)

## Notes From Sources

- faster-whisper documents PyPI installation and CUDA-related deployment notes, including Windows library considerations.
- pyannote `speaker-diarization-3.1` requires accepting model terms and using a Hugging Face access token. It ingests mono 16 kHz audio and can run on GPU.
- LangGraph can be used without LangChain and is focused on durable execution, streaming, human-in-the-loop, and stateful workflow orchestration.
- Ollama exposes `/api/chat` for local chat generation.
- Next.js Route Handlers are available under the App Router `app` directory and are suitable for custom HTTP handlers, but heavy ML work should stay in backend workers.
- Next.js Multi-Zones are the recommended future fit if `https://portal.corp.site` is a Next.js portal and AudioScratch2 should own a route subtree.
- Auth.js Keycloak provider expects OIDC issuer/client configuration and is a good fit for a confidential Next.js client.
- Keycloak OIDC endpoints support direct API token validation against the issuer/JWKS.
- TanStack Start is a full-stack React framework, not a microfrontend integration requirement; do not migrate only for portal embedding.
- Redis Streams with consumer groups provide durable, acked, replayable delivery and `XAUTOCLAIM`-based recovery of messages left pending by a crashed consumer - the basis for the `audio.jobs`, `audio.media.tasks/results`, `audio.model.tasks/results`, and `audio.events` bus. Raw pub/sub is fire-and-forget and is used only for optional `audio.events.notify` wakeups.
- ASR/diarization stay in Python because pyannote is torch/Python-only and faster-whisper (CTranslate2) has no production-grade Node binding. whisper.cpp Node bindings were considered for moving ASR into TypeScript but rejected for the MVP: it is a model/runtime swap (not a port) with word-timestamp/quality risk. FFmpeg and LLM summarization, by contrast, are subprocess/HTTP work and move cleanly to TypeScript.
