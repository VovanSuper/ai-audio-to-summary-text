#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const DEFAULT_GITLAB_SUBDOMAIN = "giltab";

export function parseArgs(argv, env = process.env) {
  const args = {
    baseUrl: undefined,
    dryRun: true,
    ensureLabels: false,
    ensureMilestones: false,
    file: undefined,
    projectId: process.env.GITLAB_PROJECT_ID,
    tokenEnv: "GITLAB_TOKEN",
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      index += 1;
      if (index >= argv.length) {
        throw new Error(`${arg} requires a value`);
      }
      return argv[index];
    };

    if (arg === "--base-url") args.baseUrl = next();
    else if (arg === "--execute") args.dryRun = false;
    else if (arg === "--ensure-labels") args.ensureLabels = true;
    else if (arg === "--ensure-milestones") args.ensureMilestones = true;
    else if (arg === "--file") args.file = next();
    else if (arg === "--project-id") args.projectId = next();
    else if (arg === "--token-env") args.tokenEnv = next();
    else if (arg === "--help" || arg === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  args.baseUrl ??= resolveGitLabBaseUrl(env);
  return args;
}

export function validatePlan(plan) {
  if (!plan || typeof plan !== "object") {
    throw new Error("plan must be a JSON object");
  }
  if (!Array.isArray(plan.sprints) || plan.sprints.length === 0) {
    throw new Error("plan.sprints must be a non-empty array");
  }

  validatePlanDuration(plan.sprints);
  plan.sprints.forEach((sprint, sprintIndex) => {
    assertString(sprint.title, `sprints[${sprintIndex}].title`);
    validateSprintDuration(sprint, sprintIndex);
    if (!Array.isArray(sprint.tasks) || sprint.tasks.length === 0) {
      throw new Error(`sprints[${sprintIndex}].tasks must be a non-empty array`);
    }
    sprint.tasks.forEach((task, taskIndex) => {
      const path = `sprints[${sprintIndex}].tasks[${taskIndex}]`;
      assertString(task.title, `${path}.title`, "task title must be a non-empty string");
      if (task.labels !== undefined && !Array.isArray(task.labels)) {
        throw new Error(`${path}.labels must be an array when present`);
      }
      if (
        task.acceptance_criteria !== undefined &&
        !Array.isArray(task.acceptance_criteria)
      ) {
        throw new Error(`${path}.acceptance_criteria must be an array when present`);
      }
      if (task.weight !== undefined && !Number.isInteger(task.weight)) {
        throw new Error(`${path}.weight must be an integer when present`);
      }
    });
  });

  return plan;
}

export function collectPlannedIssues(plan) {
  validatePlan(plan);
  return plan.sprints.flatMap((sprint) =>
    sprint.tasks.map((task) => ({
      milestone: {
        description: sprint.description || sprint.goal || "",
        due_date: sprint.due_date,
        start_date: sprint.start_date,
        title: sprint.title,
      },
      sprint,
      task,
    })),
  );
}

export function buildIssuePayload(plannedIssue) {
  const { milestone, sprint, task } = plannedIssue;
  const labels = uniqueStrings([
    ...(task.labels || []),
    task.area ? `area::${task.area}` : undefined,
    task.priority ? `priority::${task.priority}` : undefined,
  ]);

  const payload = {
    description: makeIssueDescription({ sprint, task }),
    issue_type: task.issue_type || "issue",
    labels: labels.join(","),
    milestone: milestone.title,
    title: task.key ? `[${task.key}] ${task.title}` : task.title,
  };

  if (task.due_date || sprint.due_date) {
    payload.due_date = task.due_date || sprint.due_date;
  }
  if (task.weight !== undefined) {
    payload.weight = task.weight;
  }

  return payload;
}

export async function loadPlan(path) {
  const raw = await readFile(path, "utf8");
  return validatePlan(JSON.parse(raw));
}

export async function loadEnvFile(path) {
  try {
    return parseEnvContent(await readFile(path, "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
}

export function parseEnvContent(content) {
  const env = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (key) env[key] = unquoteEnvValue(value);
  }
  return env;
}

async function main() {
  const localEnv = await loadEnvFile(".env");
  const env = { ...localEnv, ...process.env };
  const args = parseArgs(process.argv.slice(2), env);
  if (args.help) {
    printHelp();
    return;
  }
  if (!args.file) {
    throw new Error("Missing --file");
  }
  if (!args.projectId) {
    throw new Error("Missing --project-id or GITLAB_PROJECT_ID");
  }

  const plan = await loadPlan(args.file);
  const issues = collectPlannedIssues(plan);

  if (args.dryRun) {
    printDryRun({ args, issues, plan });
    return;
  }

  const token = env[args.tokenEnv];
  if (!token) {
    throw new Error(`Missing ${args.tokenEnv} environment variable`);
  }

  const client = new GitLabClient({
    baseUrl: args.baseUrl,
    projectId: args.projectId,
    token,
  });

  if (args.ensureLabels) {
    await ensureLabels(client, plan.labels || {});
  }
  if (args.ensureMilestones) {
    await ensureMilestones(client, plan.sprints);
  }

  for (const issue of issues) {
    const created = await client.createIssue(buildIssuePayload(issue));
    console.log(`#${created.iid} ${created.title}`);
  }
}

class GitLabClient {
  constructor({ baseUrl, projectId, token }) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.projectId = encodeProjectId(projectId);
    this.token = token;
  }

  async request(method, path, body) {
    const response = await fetch(`${this.baseUrl}/api/v4${path}`, {
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        "Content-Type": "application/json",
        "PRIVATE-TOKEN": this.token,
      },
      method,
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`${method} ${path} failed: ${response.status} ${text}`);
    }

    if (response.status === 204) return undefined;
    return response.json();
  }

  async createIssue(payload) {
    return this.request("POST", `/projects/${this.projectId}/issues`, payload);
  }

  async createLabel(label) {
    return this.request("POST", `/projects/${this.projectId}/labels`, label);
  }

  async createMilestone(milestone) {
    return this.request("POST", `/projects/${this.projectId}/milestones`, milestone);
  }

  async listLabels() {
    return this.request("GET", `/projects/${this.projectId}/labels?per_page=100`);
  }

  async listMilestones() {
    return this.request("GET", `/projects/${this.projectId}/milestones?per_page=100`);
  }
}

async function ensureLabels(client, labels) {
  const existing = new Set((await client.listLabels()).map((label) => label.name));
  for (const [name, options] of Object.entries(labels)) {
    if (existing.has(name)) continue;
    await client.createLabel({
      color: options.color || "#6699CC",
      description: options.description || "",
      name,
    });
    console.log(`created label ${name}`);
  }
}

async function ensureMilestones(client, sprints) {
  const existing = new Set((await client.listMilestones()).map((milestone) => milestone.title));
  for (const sprint of sprints) {
    if (existing.has(sprint.title)) continue;
    await client.createMilestone({
      description: sprint.description || sprint.goal || "",
      due_date: sprint.due_date,
      start_date: sprint.start_date,
      title: sprint.title,
    });
    console.log(`created milestone ${sprint.title}`);
  }
}

function makeIssueDescription({ sprint, task }) {
  const lines = [
    `Sprint: ${sprint.title}`,
    task.area ? `Area: ${task.area}` : undefined,
    task.priority ? `Priority: ${task.priority}` : undefined,
    task.source ? `Source: ${task.source}` : undefined,
    "",
    "## Scope",
    task.description || "Implement the planned work item described by the title.",
  ].filter((line) => line !== undefined);

  if (task.acceptance_criteria?.length) {
    lines.push("", "## Acceptance criteria");
    task.acceptance_criteria.forEach((criterion) => lines.push(`- ${criterion}`));
  }
  if (task.dependencies?.length) {
    lines.push("", "## Dependencies");
    task.dependencies.forEach((dependency) => lines.push(`- ${dependency}`));
  }
  if (task.notes) {
    lines.push("", "## Notes", task.notes);
  }

  return lines.join("\n");
}

function printDryRun({ args, issues, plan }) {
  console.log(`Dry run: ${issues.length} issue(s), ${plan.sprints.length} milestone(s)`);
  console.log(`Target: ${args.baseUrl}/api/v4/projects/${encodeProjectId(args.projectId)}`);
  for (const issue of issues) {
    const payload = buildIssuePayload(issue);
    console.log(`- [${payload.milestone}] ${payload.title}`);
  }
  console.log("Add --execute to create issues.");
}

function printHelp() {
  console.log(`Usage:
  node scripts/gitlab-upload-sprints.mjs --file docs/gitlab-sprints.example.json --project-id <id>

Options:
  --base-url <url>        GitLab base URL. Overrides GITLAB_BASE_URL / CORP_BASE_URL.
  --execute               Create GitLab records. Without this flag, dry-run only.
  --ensure-labels         Create missing project labels from the JSON label map.
  --ensure-milestones     Create missing project milestones from sprint titles.
  --file <path>           Sprint/task JSON file.
  --project-id <id|path>  GitLab project ID or URL-encoded project path.
  --token-env <name>      Environment variable containing token. Default: GITLAB_TOKEN
`);
}

function assertString(value, path, message = `${path} must be a non-empty string`) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(message);
  }
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.length > 0))];
}

function unquoteEnvValue(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function validateSprintDuration(sprint, sprintIndex) {
  if (!sprint.start_date || !sprint.due_date) return;
  const start = parseDateOnly(sprint.start_date, `sprints[${sprintIndex}].start_date`);
  const due = parseDateOnly(sprint.due_date, `sprints[${sprintIndex}].due_date`);
  const days = Math.floor((due.getTime() - start.getTime()) / 86400000) + 1;
  if (days < 1) {
    throw new Error(`sprints[${sprintIndex}].due_date must be on or after start_date`);
  }
  if (days > 14) {
    throw new Error(`sprints[${sprintIndex}] must not exceed 14 calendar days`);
  }
}

function validatePlanDuration(sprints) {
  const datedSprints = sprints.filter((sprint) => sprint.start_date && sprint.due_date);
  if (datedSprints.length === 0) return;
  const starts = datedSprints.map((sprint, index) =>
    parseDateOnly(sprint.start_date, `sprints[${index}].start_date`),
  );
  const dues = datedSprints.map((sprint, index) =>
    parseDateOnly(sprint.due_date, `sprints[${index}].due_date`),
  );
  const first = new Date(Math.min(...starts.map((date) => date.getTime())));
  const last = new Date(Math.max(...dues.map((date) => date.getTime())));
  const days = Math.floor((last.getTime() - first.getTime()) / 86400000) + 1;
  if (days > 14) {
    throw new Error("plan must not exceed 14 calendar days");
  }
}

function parseDateOnly(value, path) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${path} must use YYYY-MM-DD`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`${path} must be a valid date`);
  }
  return date;
}

export function encodeProjectId(projectId) {
  if (/%[0-9a-f]{2}/i.test(projectId)) {
    return projectId;
  }
  return encodeURIComponent(projectId);
}

export function resolveGitLabBaseUrl(env) {
  const explicit = env.GITLAB_BASE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const corpBase = env.CORP_BASE_URL?.trim();
  if (corpBase) {
    const normalized = corpBase.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    return `https://${DEFAULT_GITLAB_SUBDOMAIN}.${normalized}`;
  }

  throw new Error("Set GITLAB_BASE_URL or CORP_BASE_URL, or pass --base-url.");
}

const invokedUrl = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedUrl === import.meta.url) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
