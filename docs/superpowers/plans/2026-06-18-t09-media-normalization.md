# T09 Media Normalization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add env-driven media policy, file-size validation, and FFmpeg WAV normalization primitives to `media-ts`.

**Architecture:** Extend the shared `MediaPolicy` with `max_size_bytes`. Keep validation and normalization in `services/media-ts/src/media.ts`, with injectable subprocess runners for tests. Stream runtime wiring is out of scope.

**Tech Stack:** TypeScript, Node `fs/promises`, Node `path`, `child_process.execFile`, Vitest, shared contracts.

---

## File Structure

- Modify `packages/shared/src/contracts.ts`: add `max_size_bytes` to `MediaPolicy` and `defaultMediaPolicy`.
- Modify `packages/shared/test/contracts.test.ts`: update locked contract fixture.
- Modify `services/media-ts/src/media.ts`: add env policy parsing, file-size validation, `normalizeAudio`, and `LocalWavExtractor`.
- Modify `services/media-ts/test/media-policy.test.ts`: cover env policy parsing.
- Modify `services/media-ts/test/media-validation.test.ts`: cover size rejection.
- Create `services/media-ts/test/media-normalization.test.ts`: cover FFmpeg args and local extractor.
- Modify `docs/SPRINT_IMPLEMENTATION_PLAN.md`: add T09 status note.

## Task 1: Env-Driven MediaPolicy

- [ ] Write failing tests in `services/media-ts/test/media-policy.test.ts` for `mediaPolicyFromEnv`.
- [ ] Run `npm test -w services/media-ts -- test/media-policy.test.ts -t mediaPolicyFromEnv` and confirm failure.
- [ ] Add `max_size_bytes` to shared `MediaPolicy`, update `defaultMediaPolicy`, and export `mediaPolicyFromEnv(env)` from `services/media-ts/src/media.ts`.
- [ ] Run `npm test -w services/media-ts -- test/media-policy.test.ts -t mediaPolicyFromEnv` and `npm test -w packages/shared`; both must pass.

## Task 2: File-Size Validation

- [ ] Write a failing `validateMedia` test that creates a file larger than `policy.max_size_bytes` and expects `{ code: "FILE_TOO_LARGE" }` without calling the probe runner.
- [ ] Run `npm test -w services/media-ts -- test/media-validation.test.ts -t FILE_TOO_LARGE` and confirm failure.
- [ ] Add `FILE_TOO_LARGE` to `MediaValidationCode` and make `validateMedia()` stat the internal path before probing.
- [ ] Run `npm test -w services/media-ts -- test/media-validation.test.ts -t FILE_TOO_LARGE` and confirm pass.

## Task 3: FFmpeg Normalization

- [ ] Create `services/media-ts/test/media-normalization.test.ts` with failing tests for `normalizeAudio()` command args/timeout and `LocalWavExtractor.extractWav()`.
- [ ] Run `npm test -w services/media-ts -- test/media-normalization.test.ts` and confirm missing exports.
- [ ] Implement `normalizeAudio(inputPath, outputPath, probe, policy, runner?)`, `normalizeTimeoutMs(durationSeconds)`, and `LocalWavExtractor`.
- [ ] Run `npm test -w services/media-ts -- test/media-normalization.test.ts` and confirm pass.

## Task 4: Docs, Graph, Verification

- [ ] Add an Implemented T09 note to `docs/SPRINT_IMPLEMENTATION_PLAN.md`.
- [ ] Run `graphify update .`.
- [ ] Run:

```bash
git diff --check
npm test -w services/media-ts
npm run typecheck -w services/media-ts
npm test -w packages/shared
npm run typecheck -w packages/shared
```

- [ ] Commit:

```bash
git add packages/shared/src/contracts.ts packages/shared/test/contracts.test.ts services/media-ts/src/media.ts services/media-ts/test/media-policy.test.ts services/media-ts/test/media-validation.test.ts services/media-ts/test/media-normalization.test.ts docs/SPRINT_IMPLEMENTATION_PLAN.md graphify-out
git commit -m "feat(media): add env policy and wav normalization"
```
