# Two-Week Incremental Feature Implementation Plan

Purpose: turn the planned AudioScratch2 development work into a detailed two-week delivery backlog that can be reviewed by engineers, product owners, and imported into the corporate GitLab instance configured outside the repository.

This plan uses GitLab milestones as short delivery slices inside one fixed two-week project window. GitLab issues are implementation tasks. The import-ready source file is [docs/gitlab-sprints.example.json](gitlab-sprints.example.json). Upload instructions are in [docs/GITLAB_SPRINT_UPLOAD.md](GITLAB_SPRINT_UPLOAD.md).

## Delivery Constraint

The full feature set is planned for one maximum two-week window:

```text
Start: 2026-06-22
Finish: 2026-07-03
Duration: 10 working days, 12 calendar days
Hard cap: 14 calendar days for the entire imported plan
```

The import script validates this cap before upload. If the earliest sprint `start_date` and latest sprint `due_date` span more than 14 calendar days, upload fails.

## Delivery Strategy

The plan preserves the architecture already described in [README.md](../README.md), [project.md](../project.md), and [docs/ARCHITECTURE.md](ARCHITECTURE.md): TypeScript owns the control plane, Python is limited to ASR/diarization inference, PostgreSQL is the source of truth, and Redis Streams move work between services.

The schedule is aggressive. It assumes parallel work across API, web, worker, media, model, and operations tracks. Each daily milestone must leave the stack in a reviewable state.

Current status: Day 01 is implemented in the working tree. The remaining sprint capacity starts at Day 02 unless the team chooses to use Day 01 for review, hardening, and merge stabilization.

## Sprint Table

| Milestone | Date | Theme | Planned features | Exit criteria |
| --- | --- | --- | --- | --- |
| Day 01 | 2026-06-22 | Foundation baseline | Compose health checks and shared contracts | Implemented: Compose config validates; core DTOs are test-covered |
| Day 02 | 2026-06-23 | Database and auth boundary | jobs/job_events schema, Keycloak JWT validation, admin role extraction | Owner fields persist; `/v1/*` auth boundary is enforced |
| Day 03 | 2026-06-24 | API and dashboard shell | Owner-scoped job APIs and authenticated dashboard workflow | User can create and track a mock job |
| Day 04 | 2026-06-25 | Admin and media validation | Admin all-jobs view and media signature/ffprobe validation | Admin metadata is scoped; invalid media is rejected early |
| Day 05 | 2026-06-26 | Media normalization and bus contracts | `MediaPolicy`, FFmpeg normalization, Redis Streams schemas | Accepted media has normalized WAV metadata; stream contracts are canonical |
| Day 06 | 2026-06-29 | Worker handoff and recovery | Worker claim/dispatch/result persistence, `XAUTOCLAIM`, DLQ | Crash-safe handoff exists in mock mode |
| Day 07 | 2026-06-30 | Model sidecar | ASR and diarization task/result handling | model-py returns typed ASR and diarization payloads |
| Day 08 | 2026-07-01 | Transcript and summary | Speaker alignment and local LLM summary adapter | Completed pipeline can persist transcript and structured summary JSON |
| Day 09 | 2026-07-02 | Result UI and resumability | Result viewer, copy/download, retries, `failed_resumable` admin resume | Users see final output; admins can resume transient failures |
| Day 10 | 2026-07-03 | Operations and security gate | Cleanup, metrics/logs/events, security review | MVP is operable and ready for production deployment review |

## Task Breakdown

| ID | Milestone | Area | Task | Depends on |
| --- | --- | --- | --- | --- |
| T01 | Day 01 | platform | Finalize Docker Compose profiles and service health checks | none |
| T02 | Day 01 | contracts | Lock shared job, media, model, event, transcript, and summary contracts | T01 |
| T03 | Day 02 | database | Create initial jobs and job_events schema ownership in `packages/db` | T02 |
| T04 | Day 02 | auth | Add Keycloak JWT validation and admin role extraction | T02 |
| T05 | Day 03 | api | Implement owner-scoped job create/list/status/result shells | T03, T04 |
| T06 | Day 03 | web | Add authenticated dashboard, upload form, job list, and job detail layout | T05 |
| T07 | Day 04 | admin | Add admin all-jobs visibility and initiator fields | T05, T06 |
| T08 | Day 04 | media | Implement signature and ffprobe validation in `media-ts` | T05 |
| T09 | Day 05 | media | Implement env-driven `MediaPolicy` and FFmpeg normalization | T08 |
| T10 | Day 05 | bus | Define Redis Streams schemas and consumer group bootstrap | T02 |
| T11 | Day 06 | worker | Implement worker claim, media dispatch, result consume, and idempotency | T09, T10 |
| T12 | Day 06 | recovery | Add `XAUTOCLAIM`, delivery-count cap, and dead-letter handling | T11 |
| T13 | Day 07 | model | Implement model sidecar ASR request/result handling | T10, T11 |
| T14 | Day 07 | model | Implement diarization request/result handling | T13 |
| T15 | Day 08 | worker | Align ASR words to diarization turns and persist transcript JSON | T14 |
| T16 | Day 08 | summary | Add local LLM summary adapter with JSON-schema validation and repair | T15 |
| T17 | Day 09 | web | Build result viewer for transcript, summary, warnings, copy, and download | T16 |
| T18 | Day 09 | recovery | Add transient failure classification, retries, and `failed_resumable` resume | T12, T15, T16 |
| T19 | Day 10 | operations | Add cleanup, metrics, structured logs, and admin warning/event views | T17, T18 |
| T20 | Day 10 | security | Run security review for uploads, auth scopes, secrets, logs, and retention | T19 |

## Implemented Day 01 Baseline

Day 01 is complete enough to be treated as sprint foundation:

- `worker-ts`, `media-ts`, and `model-py` have Compose healthcheck commands.
- `packages/shared` owns canonical stream names, consumer groups, dead-letter stream names, default media policy, job/event/list DTOs, and stream envelope helpers.
- `media-ts` and `worker-ts` use the shared default media policy instead of local copies.
- Verification has passed for shared/media/model/worker tests, typecheck, build, Compose config, and graphify update.

## Delivery Visualization

```mermaid
gantt
    title AudioScratch2 Two-Week Delivery
    dateFormat  YYYY-MM-DD
    axisFormat  %m-%d

    section Week 1
    Day 01 - Foundation baseline              :d1, 2026-06-22, 1d
    Day 02 - Database and auth boundary       :d2, 2026-06-23, 1d
    Day 03 - API and dashboard shell          :d3, 2026-06-24, 1d
    Day 04 - Admin and media validation       :d4, 2026-06-25, 1d
    Day 05 - Media normalization and bus      :d5, 2026-06-26, 1d

    section Week 2
    Day 06 - Worker handoff and recovery      :d6, 2026-06-29, 1d
    Day 07 - Model sidecar                    :d7, 2026-06-30, 1d
    Day 08 - Transcript and summary           :d8, 2026-07-01, 1d
    Day 09 - Result UI and resumability       :d9, 2026-07-02, 1d
    Day 10 - Operations and security gate     :d10, 2026-07-03, 1d
```

```mermaid
flowchart LR
    D1["Day 01<br/>contracts + compose"] --> D2["Day 02<br/>schema + auth"]
    D2 --> D3["Day 03<br/>API + dashboard"]
    D3 --> D4["Day 04<br/>admin + validation"]
    D4 --> D5["Day 05<br/>normalize + streams"]
    D5 --> D6["Day 06<br/>worker + recovery"]
    D6 --> D7["Day 07<br/>ASR + diarization"]
    D7 --> D8["Day 08<br/>transcript + summary"]
    D8 --> D9["Day 09<br/>results + resume"]
    D9 --> D10["Day 10<br/>ops + security"]

    D2 -. owner model .-> D7
    D5 -. normalized WAV .-> D7
    D6 -. durable bus .-> D9
```

## Parallel Work Assumptions

The two-week target is only realistic if these workstreams run in parallel:

| Workstream | Primary days | Main owner focus |
| --- | --- | --- |
| API/auth/db | Day 01-Day 03 | Contracts, schema, Keycloak validation, owner-scoped API |
| Web/admin | Day 03-Day 04, Day 09 | Dashboard, admin scope, result viewer |
| Media/bus/worker | Day 04-Day 06 | Validation, normalization, streams, orchestrator handoff |
| Model/transcript/summary | Day 07-Day 08 | ASR, diarization, alignment, summary |
| Recovery/operations/security | Day 06, Day 09-Day 10 | DLQ, retries, cleanup, metrics, final review |

## Definition Of Ready

A task is ready when:

- The expected behavior is stated as acceptance criteria.
- Dependencies are visible in the issue body.
- Required API/schema changes are named.
- Test scope is clear.
- Security or data-retention implications are identified.

## Definition Of Done

A task is done when:

- Tests pass for the changed workspace.
- Typecheck passes where TypeScript is touched.
- `docker compose config` remains valid when Compose files change.
- The related docs are updated.
- The merge request names behavior changes, tests run, migrations, and screenshots for UI work.

## Import Mapping

| Planning field | GitLab target |
| --- | --- |
| Task `key` (`T01`–`T20`) | Prefix on issue title (`[T01] …`) for traceability and idempotent re-import |
| Daily milestone title | Project milestone title |
| Daily milestone start/due date | Milestone start/due date |
| Task title | Issue title |
| Task description | Issue description |
| Task `area` | Label `area::<name>` |
| Task `priority` | Label `priority::<P0-P3>` |
| Task `weight` | Issue weight when the GitLab edition supports it |
| Task `due_date` | Issue due date |
| Task acceptance criteria | Markdown checklist in issue description |
