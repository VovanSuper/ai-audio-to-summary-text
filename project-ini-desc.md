# Audio transcribe, extract speakers, their texts, extract summary

## Purpose:
  make service and UI (next.js app) which takes audio file as input,
  - makes verifications (file is actually audio (support a few modern formats of audio), not exceeding 2 hours of time and not bigger then 50Mb), 
  - extracts texts  by roles (speakers) in the audio. Audio is in Russian. 

--- 

### Details:
- Use very latest models (small) like qwen3.5, gemma4 (2 - 4 B params), or such for tasks (advise on production setup: preferable model size, hardware requirement - only CPU / ram servers/VMs). 
- Use `typescript` as much as possible. Use latest versions of libs, frameworks (also use node.js >=v24, `uv` for python libs/tasks, latest `llm`s etc). Use docker and docker compose for every task (ie, run `ollama` inside `docker` / `docker model` runner for every llm / task), etc.