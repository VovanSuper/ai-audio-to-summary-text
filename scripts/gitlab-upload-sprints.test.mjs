import assert from "node:assert/strict";
import test from "node:test";

import {
  buildIssuePayload,
  collectPlannedIssues,
  encodeProjectId,
  parseEnvContent,
  parseArgs,
  resolveGitLabBaseUrl,
  validatePlan,
} from "./gitlab-upload-sprints.mjs";

const samplePlan = {
  labels: {
    "type::feature": { color: "#4285F4", description: "Feature work" },
  },
  sprints: [
    {
      title: "Sprint 01 - Foundation",
      start_date: "2026-06-22",
      due_date: "2026-07-03",
      tasks: [
        {
          title: "Create repository scaffold",
          area: "platform",
          priority: "P1",
          weight: 3,
          due_date: "2026-06-25",
          labels: ["type::feature"],
          acceptance_criteria: ["Docker Compose starts"],
        },
      ],
    },
  ],
};

test("parseArgs defaults to dry-run mode", () => {
  const args = parseArgs([
    "--file",
    "docs/gitlab-sprints.example.json",
    "--project-id",
    "123",
  ], { CORP_BASE_URL: "corp.example.test" });

  assert.equal(args.dryRun, true);
  assert.equal(args.baseUrl, "https://giltab.corp.example.test");
  assert.equal(args.file, "docs/gitlab-sprints.example.json");
  assert.equal(args.projectId, "123");
});

test("resolveGitLabBaseUrl prefers explicit GitLab URL over corp base URL", () => {
  assert.equal(
    resolveGitLabBaseUrl({
      GITLAB_BASE_URL: "https://gitlab.example.test",
      CORP_BASE_URL: "corp.example.test",
    }),
    "https://gitlab.example.test",
  );
});

test("resolveGitLabBaseUrl derives GitLab URL from CORP_BASE_URL", () => {
  assert.equal(
    resolveGitLabBaseUrl({ CORP_BASE_URL: "corp.example.test" }),
    "https://giltab.corp.example.test",
  );
});

test("resolveGitLabBaseUrl requires env when no base URL is configured", () => {
  assert.throws(
    () => resolveGitLabBaseUrl({}),
    /Set GITLAB_BASE_URL or CORP_BASE_URL/,
  );
});

test("parseEnvContent reads simple dotenv assignments without comments", () => {
  assert.deepEqual(
    parseEnvContent("CORP_BASE_URL=corp.example.test\n# ignored\nGITLAB_PROJECT_ID=42\n"),
    {
      CORP_BASE_URL: "corp.example.test",
      GITLAB_PROJECT_ID: "42",
    },
  );
});

test("encodeProjectId preserves already encoded project paths", () => {
  assert.equal(encodeProjectId("group%2Fproject"), "group%2Fproject");
  assert.equal(encodeProjectId("group/project"), "group%2Fproject");
});

test("validatePlan rejects malformed sprint tasks", () => {
  assert.throws(
    () =>
      validatePlan({
        sprints: [{ title: "Sprint 01", tasks: [{ labels: "bad" }] }],
      }),
    /task title must be a non-empty string/,
  );
});

test("validatePlan rejects a delivery plan longer than 14 calendar days", () => {
  assert.throws(
    () =>
      validatePlan({
        sprints: [
          {
            title: "Sprint 01",
            start_date: "2026-06-01",
            due_date: "2026-06-05",
            tasks: [{ title: "Task" }],
          },
          {
            title: "Sprint 02",
            start_date: "2026-06-20",
            due_date: "2026-06-20",
            tasks: [{ title: "Task" }],
          },
        ],
      }),
    /plan must not exceed 14 calendar days/,
  );
});

test("collectPlannedIssues preserves sprint milestone and task labels", () => {
  const issues = collectPlannedIssues(samplePlan);

  assert.equal(issues.length, 1);
  assert.equal(issues[0].milestone.title, "Sprint 01 - Foundation");
  assert.deepEqual(issues[0].task.labels, ["type::feature"]);
});

test("buildIssuePayload maps sprint task to GitLab issue fields", () => {
  const [planned] = collectPlannedIssues(samplePlan);
  const payload = buildIssuePayload(planned);

  assert.equal(payload.title, "Create repository scaffold");
  assert.equal(payload.milestone, "Sprint 01 - Foundation");
  assert.equal(payload.due_date, "2026-06-25");
  assert.equal(payload.weight, 3);
  assert.equal(payload.labels, "type::feature,area::platform,priority::P1");
  assert.match(payload.description, /Acceptance criteria/);
  assert.match(payload.description, /Docker Compose starts/);
});

test("buildIssuePayload prefixes the issue title with the task key when present", () => {
  const keyedPlan = {
    sprints: [
      {
        title: "Sprint 01 - Foundation",
        start_date: "2026-06-22",
        due_date: "2026-07-03",
        tasks: [{ key: "T01", title: "Create repository scaffold" }],
      },
    ],
  };
  const [planned] = collectPlannedIssues(keyedPlan);

  assert.equal(buildIssuePayload(planned).title, "[T01] Create repository scaffold");
});
