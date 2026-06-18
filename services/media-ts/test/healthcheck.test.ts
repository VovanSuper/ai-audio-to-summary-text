import { describe, expect, test } from "vitest";

import { parseTcpEndpoint } from "../src/healthcheck.js";

describe("media-ts healthcheck helpers", () => {
  test("parses Redis URLs into TCP endpoints", () => {
    expect(parseTcpEndpoint("redis://redis:6379/0", 6379)).toEqual({
      host: "redis",
      port: 6379
    });
  });

  test("uses the default port when URL omits an explicit port", () => {
    expect(parseTcpEndpoint("redis://cache/0", 6379)).toEqual({
      host: "cache",
      port: 6379
    });
  });
});
