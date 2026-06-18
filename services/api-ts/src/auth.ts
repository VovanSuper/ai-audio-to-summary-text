// Authentication boundary for the control plane (Day 02 / T04).
//
// Two modes behind one `Principal` abstraction:
//   - AUTH_ENABLED!=true  -> trusted-header shim (local dev, CI, tests).
//   - AUTH_ENABLED=true   -> verify a Keycloak bearer JWT against the realm
//                            JWKS, check issuer/audience, and read roles from
//                            both realm_access and resource_access.
//
// The `jose` dependency is imported lazily so the disabled path (and the test
// suite, which injects its own verifier) never loads it.

export type Principal = {
  subject: string;
  issuer?: string;
  roles: string[];
  isAdmin: boolean;
  username?: string;
  email?: string;
  displayName?: string;
};

export type AuthConfig = {
  enabled: boolean;
  issuerUrl?: string;
  audience?: string;
  adminRoles: string[];
};

export type VerifiedClaims = {
  sub?: unknown;
  iss?: unknown;
  preferred_username?: unknown;
  email?: unknown;
  name?: unknown;
  realm_access?: unknown;
  resource_access?: unknown;
  [key: string]: unknown;
};

export type TokenVerifier = (token: string) => Promise<VerifiedClaims>;

export type PrincipalResolver = (request: { headers: Record<string, unknown> }) => Promise<Principal>;

const DEFAULT_ADMIN_ROLE = "audioscratch-admin";

export function unauthorized(message: string): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = 401;
  err.code = "UNAUTHORIZED";
  return err;
}

export function authConfigFromEnv(env: Record<string, string | undefined> = process.env): AuthConfig {
  const enabled = String(env.AUTH_ENABLED ?? "").toLowerCase() === "true";
  const adminRoles = (env.AUTH_ADMIN_ROLES ?? DEFAULT_ADMIN_ROLE)
    .split(",")
    .map((role) => role.trim())
    .filter(Boolean);
  return {
    enabled,
    issuerUrl: env.KEYCLOAK_ISSUER_URL || undefined,
    audience: env.KEYCLOAK_AUDIENCE || undefined,
    adminRoles: adminRoles.length > 0 ? adminRoles : [DEFAULT_ADMIN_ROLE]
  };
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

type ExtractPrincipalOptions = {
  audience?: string;
  issuer?: string;
};

function collectRoles(claims: VerifiedClaims, audience?: string): string[] {
  const roles = new Set<string>();
  const pushFrom = (value: unknown) => {
    const list = (value as { roles?: unknown } | null | undefined)?.roles;
    if (Array.isArray(list)) {
      for (const role of list) if (typeof role === "string") roles.add(role);
    }
  };
  pushFrom(claims.realm_access);
  const resource = claims.resource_access;
  if (resource && typeof resource === "object") {
    const resources = resource as Record<string, unknown>;
    if (audience) pushFrom(resources[audience]);
    else for (const client of Object.values(resources)) pushFrom(client);
  }
  return [...roles];
}

export function extractPrincipalFromClaims(claims: VerifiedClaims, adminRoles: string[], options: ExtractPrincipalOptions = {}): Principal {
  const subject = asString(claims.sub);
  if (!subject) throw unauthorized("Token is missing a subject (sub) claim.");
  const roles = collectRoles(claims, options.audience);
  return {
    subject,
    issuer: asString(claims.iss) ?? options.issuer,
    roles,
    isAdmin: roles.some((role) => adminRoles.includes(role)),
    username: asString(claims.preferred_username),
    email: asString(claims.email),
    displayName: asString(claims.name)
  };
}

export function principalFromHeaders(headers: Record<string, unknown>, adminRoles: string[]): Principal {
  const subject = typeof headers["x-audioscratch-subject"] === "string" ? (headers["x-audioscratch-subject"] as string) : "local-user";
  const rolesHeader = typeof headers["x-audioscratch-roles"] === "string" ? (headers["x-audioscratch-roles"] as string) : "";
  const roles = rolesHeader.split(",").map((role) => role.trim()).filter(Boolean);
  return {
    subject,
    issuer: asString(headers["x-audioscratch-issuer"]),
    roles,
    isAdmin: roles.some((role) => adminRoles.includes(role)),
    username: asString(headers["x-audioscratch-username"]),
    email: asString(headers["x-audioscratch-email"]),
    displayName: asString(headers["x-audioscratch-name"])
  };
}

export function bearerToken(headers: Record<string, unknown>): string | null {
  const header = headers["authorization"] ?? headers["Authorization"];
  if (typeof header !== "string") return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

export function createJoseVerifier(config: AuthConfig): TokenVerifier {
  if (!config.issuerUrl) {
    throw new Error("KEYCLOAK_ISSUER_URL is required when AUTH_ENABLED=true");
  }
  if (!config.audience) {
    throw new Error("KEYCLOAK_AUDIENCE is required when AUTH_ENABLED=true");
  }
  const issuer = config.issuerUrl.replace(/\/+$/, "");
  const audience = config.audience;
  let jwks: ReturnType<Awaited<typeof import("jose")>["createRemoteJWKSet"]> | undefined;
  return async (token: string) => {
    const jose = await import("jose");
    if (!jwks) {
      jwks = jose.createRemoteJWKSet(new URL(`${issuer}/protocol/openid-connect/certs`));
    }
    const { payload } = await jose.jwtVerify(token, jwks, {
      issuer,
      audience
    });
    return payload as VerifiedClaims;
  };
}

export function createPrincipalResolver(config: AuthConfig, verify?: TokenVerifier): PrincipalResolver {
  if (!config.enabled) {
    return async (request) => principalFromHeaders(request.headers, config.adminRoles);
  }
  if (!config.audience) {
    throw new Error("KEYCLOAK_AUDIENCE is required when AUTH_ENABLED=true");
  }
  const issuer = config.issuerUrl?.replace(/\/+$/, "");
  const verifier = verify ?? createJoseVerifier(config);
  return async (request) => {
    const token = bearerToken(request.headers);
    if (!token) throw unauthorized("Missing bearer token.");
    let claims: VerifiedClaims;
    try {
      claims = await verifier(token);
    } catch (err) {
      throw unauthorized(`Invalid bearer token: ${(err as Error).message}`);
    }
    return extractPrincipalFromClaims(claims, config.adminRoles, { audience: config.audience, issuer });
  };
}
