import { describe, expect, test } from "vitest";

import {
  authConfigFromEnv,
  bearerToken,
  createJoseVerifier,
  createPrincipalResolver,
  extractPrincipalFromClaims,
  principalFromHeaders,
  type AuthConfig,
  type VerifiedClaims
} from "../src/auth.js";

const adminRoles = ["audioscratch-admin"];

describe("extractPrincipalFromClaims", () => {
  test("merges realm and resource roles and detects admin", () => {
    const claims: VerifiedClaims = {
      sub: "user-1",
      preferred_username: "alice",
      email: "alice@example.com",
      name: "Alice A",
      realm_access: { roles: ["offline_access", "audioscratch-admin"] },
      resource_access: { "api-client": { roles: ["uma_protection"] } }
    };
    const principal = extractPrincipalFromClaims(claims, adminRoles, { audience: "api-client" });
    expect(principal.subject).toBe("user-1");
    expect(principal.isAdmin).toBe(true);
    expect(principal.roles).toEqual(expect.arrayContaining(["audioscratch-admin", "uma_protection"]));
    expect(principal).toMatchObject({ username: "alice", email: "alice@example.com", displayName: "Alice A" });
  });

  test("detects admin role granted only through resource_access", () => {
    const claims: VerifiedClaims = {
      sub: "user-2",
      resource_access: { "api-client": { roles: ["audioscratch-admin"] } }
    };
    expect(extractPrincipalFromClaims(claims, adminRoles, { audience: "api-client" }).isAdmin).toBe(true);
  });

  test("does not grant admin from another resource client", () => {
    const claims: VerifiedClaims = {
      sub: "user-2",
      resource_access: {
        "other-client": { roles: ["audioscratch-admin"] },
        "api-client": { roles: ["audioscratch-user"] }
      }
    };
    const principal = extractPrincipalFromClaims(claims, adminRoles, { audience: "api-client" });
    expect(principal.isAdmin).toBe(false);
    expect(principal.roles).toEqual(["audioscratch-user"]);
  });

  test("extracts issuer from iss with a configured fallback", () => {
    expect(extractPrincipalFromClaims({ sub: "user-4", iss: "https://issuer.example/realms/audio" }, adminRoles).issuer).toBe(
      "https://issuer.example/realms/audio"
    );
    expect(extractPrincipalFromClaims({ sub: "user-5" }, adminRoles, { issuer: "https://fallback.example/realms/audio" }).issuer).toBe(
      "https://fallback.example/realms/audio"
    );
  });

  test("non-admin token has isAdmin false", () => {
    const principal = extractPrincipalFromClaims({ sub: "user-3", realm_access: { roles: ["user"] } }, adminRoles);
    expect(principal.isAdmin).toBe(false);
    expect(principal.roles).toEqual(["user"]);
  });

  test("throws 401 when the subject claim is missing", () => {
    expect(() => extractPrincipalFromClaims({ realm_access: { roles: [] } }, adminRoles)).toThrowError(/subject/);
  });
});

describe("principalFromHeaders (shim)", () => {
  test("defaults to local-user with no roles", () => {
    expect(principalFromHeaders({}, adminRoles)).toMatchObject({ subject: "local-user", roles: [], isAdmin: false });
  });

  test("reads subject and admin role from headers", () => {
    const principal = principalFromHeaders(
      { "x-audioscratch-subject": "admin", "x-audioscratch-roles": "audioscratch-admin, user" },
      adminRoles
    );
    expect(principal).toMatchObject({ subject: "admin", isAdmin: true });
    expect(principal.roles).toEqual(["audioscratch-admin", "user"]);
  });
});

describe("bearerToken", () => {
  test("extracts the token from a Bearer header, case-insensitively", () => {
    expect(bearerToken({ authorization: "Bearer abc.def.ghi" })).toBe("abc.def.ghi");
    expect(bearerToken({ Authorization: "bearer xyz" })).toBe("xyz");
  });

  test("returns null without a bearer header", () => {
    expect(bearerToken({})).toBeNull();
    expect(bearerToken({ authorization: "Basic foo" })).toBeNull();
  });
});

describe("authConfigFromEnv", () => {
  test("is disabled by default with the default admin role", () => {
    expect(authConfigFromEnv({})).toMatchObject({ enabled: false, adminRoles: ["audioscratch-admin"] });
  });

  test("enables and parses Keycloak settings", () => {
    const config = authConfigFromEnv({
      AUTH_ENABLED: "true",
      KEYCLOAK_ISSUER_URL: "https://auth.example.test/realms/audio",
      KEYCLOAK_AUDIENCE: "api-client",
      AUTH_ADMIN_ROLES: "audioscratch-admin, ops"
    });
    expect(config).toEqual({
      enabled: true,
      issuerUrl: "https://auth.example.test/realms/audio",
      audience: "api-client",
      adminRoles: ["audioscratch-admin", "ops"]
    });
  });
});

describe("createPrincipalResolver", () => {
  const enabled: AuthConfig = { enabled: true, issuerUrl: "https://auth.example.test/realms/audio", audience: "api-client", adminRoles };

  test("disabled config falls back to the header shim", async () => {
    const resolve = createPrincipalResolver({ enabled: false, adminRoles });
    const principal = await resolve({ headers: { "x-audioscratch-subject": "user-1" } });
    expect(principal.subject).toBe("user-1");
  });

  test("enabled config verifies a bearer token and extracts the principal", async () => {
    const resolve = createPrincipalResolver(enabled, async (token) => {
      expect(token).toBe("good-token");
      return { sub: "user-9", realm_access: { roles: ["audioscratch-admin"] } };
    });
    const principal = await resolve({ headers: { authorization: "Bearer good-token" } });
    expect(principal).toMatchObject({ subject: "user-9", isAdmin: true });
  });

  test("enabled config rejects a missing token with 401", async () => {
    const resolve = createPrincipalResolver(enabled, async () => ({ sub: "never" }));
    await expect(resolve({ headers: {} })).rejects.toMatchObject({ statusCode: 401, code: "UNAUTHORIZED" });
  });

  test("enabled config maps verifier failure to 401", async () => {
    const resolve = createPrincipalResolver(enabled, async () => {
      throw new Error("signature verification failed");
    });
    await expect(resolve({ headers: { authorization: "Bearer bad" } })).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe("createJoseVerifier", () => {
  test("requires audience when auth is enabled", () => {
    expect(() => createJoseVerifier({ enabled: true, issuerUrl: "https://auth.example.test/realms/audio", adminRoles })).toThrow(
      /KEYCLOAK_AUDIENCE/
    );
  });
});
