# References

These references were checked while preparing the project docs on 2026-04-24.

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

## Next.js

- Next.js Route Handlers: [https://nextjs.org/docs/app/getting-started/route-handlers](https://nextjs.org/docs/app/getting-started/route-handlers)

## Workflow Libraries

- LangGraph overview: [https://docs.langchain.com/oss/python/langgraph/overview](https://docs.langchain.com/oss/python/langgraph/overview)

## Notes From Sources

- faster-whisper documents PyPI installation and CUDA-related deployment notes, including Windows library considerations.
- pyannote `speaker-diarization-3.1` requires accepting model terms and using a Hugging Face access token. It ingests mono 16 kHz audio and can run on GPU.
- LangGraph can be used without LangChain and is focused on durable execution, streaming, human-in-the-loop, and stateful workflow orchestration.
- Ollama exposes `/api/chat` for local chat generation.
- Next.js Route Handlers are available under the App Router `app` directory and are suitable for custom HTTP handlers, but heavy ML work should stay in backend workers.
