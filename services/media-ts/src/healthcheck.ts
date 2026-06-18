import { access } from "node:fs/promises";
import net from "node:net";

export type TcpEndpoint = {
  host: string;
  port: number;
};

export function parseTcpEndpoint(rawUrl: string, defaultPort: number): TcpEndpoint {
  const url = new URL(rawUrl);
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : defaultPort
  };
}

export async function checkTcpEndpoint(endpoint: TcpEndpoint, timeoutMs = 2_000): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection(endpoint);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`Timed out connecting to ${endpoint.host}:${endpoint.port}`));
    }, timeoutMs);

    socket.once("connect", () => {
      clearTimeout(timer);
      socket.end();
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

export async function runHealthcheck(): Promise<void> {
  const redisUrl = process.env.REDIS_URL ?? "redis://redis:6379/0";
  const storageRoot = process.env.STORAGE_ROOT ?? "/data";

  await checkTcpEndpoint(parseTcpEndpoint(redisUrl, 6379));
  await access(storageRoot);
}

if (process.argv[1]?.endsWith("healthcheck.js")) {
  runHealthcheck().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
