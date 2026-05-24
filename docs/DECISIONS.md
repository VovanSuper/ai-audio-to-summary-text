# Architecture Decisions

## ADR-001: Use A Deterministic Pipeline For MVP

Decision: use explicit Python pipeline code and a job queue instead of LangChain agents.

Reason:

- The workflow is fixed and auditable.
- Each stage has clear inputs and outputs.
- Errors need deterministic handling.
- Upload validation and media processing should not be delegated to LLM abstractions.

Consequence:

- Slightly more custom orchestration code.
- Easier debugging, testing, and security review.

## ADR-002: Do Not Use LangChain In MVP

Decision: do not add LangChain for initial summarization.

Reason:

- Calling Ollama `/api/chat` directly is simple.
- Pydantic can validate structured output.
- LangChain would add dependency surface without solving a current problem.

Consequence:

- If multiple LLM providers are added later, implement a small local interface first.
- Reconsider LangChain only if provider abstraction becomes valuable.

## ADR-003: Consider LangGraph Later, Not Now

Decision: keep LangGraph out of the MVP.

Reason:

- The MVP pipeline can be represented as database job states.
- Redis queue plus Postgres state is enough for resumability and observability.
- LangGraph is better suited when the workflow becomes long-running, stateful, branching, or human-in-the-loop.

Consequence:

- Future migration is possible because stages are already explicit nodes conceptually.

## ADR-004: Use FastAPI For The Service Layer

Decision: implement the backend API in FastAPI.

Reason:

- Strong Python ecosystem fit for FFmpeg wrappers, faster-whisper, pyannote, PyTorch, and Pydantic.
- Async HTTP endpoints are straightforward.
- The worker can share schemas and settings with the API.

Consequence:

- The frontend remains decoupled from Python processing details.

## ADR-005: Use Next.js Only For UI And BFF Behavior

Decision: use Next.js App Router for frontend and lightweight API proxy behavior, not heavy processing.

Reason:

- Upload UX and result browsing fit Next.js well.
- Long-running ML processing does not belong in frontend route handlers.

Consequence:

- Browser calls Next.js or FastAPI depending on final deployment shape.
- Heavy processing stays in the worker.

## ADR-006: Use faster-whisper For ASR

Decision: use faster-whisper with CTranslate2 models.

Reason:

- Good local inference performance.
- Practical quantization options for limited VRAM.
- Compatible with Whisper-family multilingual ASR.

Consequence:

- Need model benchmarking on the target RTX 3060.
- Need careful fallback settings for memory pressure.

## ADR-007: Use pyannote For Speaker Diarization

Decision: use pyannote speaker diarization for speaker turns.

Reason:

- It is a strong standard option for diarization.
- It supports speaker count hints and GPU execution.

Consequence:

- Requires Hugging Face token and accepted model terms.
- Speaker labels identify turns, not real-world identities.

## ADR-008: Use Host Ollama First

Decision: call host Ollama from Docker containers first.

Reason:

- Ollama is already installed locally.
- `qwen3.5:4b` loads reliably on the host while Docker, ASR, and diarization services are running.
- Larger local Qwen models can exceed currently available system memory during the full production stack.
- Avoids Docker GPU complexity at the start.

Consequence:

- Local development depends on Ollama running on the host.
- Production deployment can later move Ollama into a service or separate inference host.

## ADR-009: Use Python Worker For Real Production ML In Both Runtime Profiles

Decision: `prod:py` and `prod:ts` both use the Python worker for real faster-whisper, pyannote, FFmpeg, and the selected local LLM provider.

Reason:

- faster-whisper and pyannote are Python-first libraries.
- Keeping production ML in one worker avoids divergent ASR and diarization behavior.
- The TypeScript API can still be exercised with real production outputs by sharing the queue and database contract.

Consequence:

- The TypeScript worker remains a mock/development orchestration path.
- A future all-TypeScript real worker would need a separate supported ASR and diarization backend or a local Python sidecar contract.
