# Upload Sprints And Tasks To GitLab

Target GitLab instance: configured outside the repository through `GITLAB_BASE_URL` or local `.env` `CORP_BASE_URL`.

This guide uploads the two-week backlog from [docs/gitlab-sprints.example.json](gitlab-sprints.example.json) into GitLab. The script creates GitLab issues and can optionally create missing project labels and milestones first.

The whole imported plan is capped at 14 calendar days. The example file uses 10 one-day milestones inside `2026-06-22` through `2026-07-03`, so all planned features fit into a single two-week delivery window.

Official API references:

- GitLab Issues API: `POST /projects/:id/issues` supports issue title, description, labels, milestone, due date, weight, and issue type.
- GitLab Project Milestones API: `POST /projects/:id/milestones` creates project milestones with title, description, start date, and due date.
- GitLab Project Labels API: `POST /projects/:id/labels` creates project labels with name, color, and description.

## Prerequisites

1. A GitLab personal, project, or group access token with permission to create issues. Use a token scope that your GitLab instance allows for API writes, usually `api`.
2. Maintainer or sufficient project role to create labels/milestones if using `--ensure-labels` or `--ensure-milestones`.
3. Node.js 24+.
4. The numeric GitLab project ID, or a URL-encoded project path.

## Find The Project ID

Open the project in the browser using the host from your local environment:

```text
<GITLAB_BASE_URL>/<group>/<project>
```

GitLab usually shows the project ID on the project overview page. If you use a project path instead of numeric ID, the script accepts either raw slashes or URL-encoded slashes:

```text
group/subgroup/audioscratch2 -> group%2Fsubgroup%2Faudioscratch2
```

## Configure Environment

PowerShell:

```powershell
$env:GITLAB_TOKEN = "<token>"
$env:GITLAB_PROJECT_ID = "<project-id-or-url-encoded-path>"
$env:GITLAB_BASE_URL = "https://<gitlab-host>"
```

Alternatively, keep `CORP_BASE_URL` in the untracked local `.env`; the script will derive the GitLab host from that value when `GITLAB_BASE_URL` is not set.

Do not commit real tokens to this repository.

## Dry Run

Dry-run is the default and does not write to GitLab:

```powershell
node scripts/gitlab-upload-sprints.mjs `
  --file docs/gitlab-sprints.example.json `
  --project-id $env:GITLAB_PROJECT_ID
```

Expected output:

```text
Dry run: 20 issue(s), 10 milestone(s)
Target: https://<gitlab-host>/api/v4/projects/<project>
- [Day 01 - Foundation baseline] [T01] Finalize Docker Compose profiles and service health checks
...
Add --execute to create issues.
```

Review the output before running with `--execute`.

## Create Missing Labels And Milestones

Run this once per project, or whenever the sprint JSON adds new labels/milestones:

```powershell
node scripts/gitlab-upload-sprints.mjs `
  --file docs/gitlab-sprints.example.json `
  --project-id $env:GITLAB_PROJECT_ID `
  --ensure-labels `
  --ensure-milestones `
  --execute
```

The script only checks labels/milestones by name. If a label or milestone exists with the same name but different metadata, it leaves the existing GitLab object unchanged.

## Create Issues

The same command creates all issues after optional labels/milestones:

```powershell
node scripts/gitlab-upload-sprints.mjs `
  --file docs/gitlab-sprints.example.json `
  --project-id $env:GITLAB_PROJECT_ID `
  --execute
```

Use `--ensure-labels --ensure-milestones` if the project is empty.

## Safety Notes

- The script does not delete or update existing GitLab issues.
- The script does not de-duplicate issues. Re-running `--execute` creates another copy of each task.
- Always run dry-run first.
- Each task carries a stable `key` (`T01`–`T20`) that the script prepends to the issue title (`[T01] …`). To make imports idempotent, add a search-before-create step that skips a task when an issue whose title starts with its `[<key>]` prefix already exists.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `401 Unauthorized` | Missing or invalid token | Recreate token and set `GITLAB_TOKEN` |
| `403 Forbidden` | Token lacks role/scope | Use a token with API write access and sufficient project role |
| `404 Project Not Found` | Wrong project ID/path or no access | Check project ID and membership |
| `400 milestone is invalid` | Milestone does not exist | Run with `--ensure-milestones --execute` first |
| Labels not attached | Labels do not exist or scoped labels are restricted | Run with `--ensure-labels --execute` or create labels manually |

## Custom Backlog File

Copy `docs/gitlab-sprints.example.json` to a new file and edit:

```powershell
Copy-Item docs/gitlab-sprints.example.json docs/gitlab-sprints.prod.json
```

Then upload the new file:

```powershell
node scripts/gitlab-upload-sprints.mjs `
  --file docs/gitlab-sprints.prod.json `
  --project-id $env:GITLAB_PROJECT_ID
```
