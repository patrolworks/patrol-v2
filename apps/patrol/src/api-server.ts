import { loadApiToken, tokenMatches } from "./api-token.ts";

/**
 * The loopback HTTP/JSON API gate chain (gate M2–M5, M3b, M4b, M5b), in order, before any handler runs:
 * strict `Host` parse (421; a missing Host is refused, never resolved from the URL), exact `Origin`
 * (403; a foreign Origin is refused on every method, a missing one only on GET), a query-string token is
 * never accepted (401), then the bearer token compared over SHA-256 digests (401). `/health` passes the
 * Host and Origin gates and waives only the token. The bind is loopback-only by construction: the factory
 * refuses any other hostname before a socket exists (A7).
 */

export class ApiServerRefused extends Error {
  readonly kind: "bind-refused" | "token-refused";
  constructor(kind: "bind-refused" | "token-refused") {
    super(
      kind === "bind-refused"
        ? "bind refused: loopback only (127.0.0.1)"
        : "token refused: empty token",
    );
    this.kind = kind;
  }
}

/**
 * Strict Host shape: exactly `127.0.0.1` with one optional numeric port; userinfo, a trailing dot, a second
 * colon or a leading-zero port never match. A missing port means the HTTP default (80), so the effective
 * port must equal the listen port — scheme-default normalization applied once, by parse, never by cutting.
 */
export function parseHostHeader(host: string | null, listenPort: number): boolean {
  if (host === null || host === "") return false;
  const match = /^127\.0\.0\.1(?::([0-9]{1,5}))?$/.exec(host);
  if (match === null) return false;
  const portText = match[1];
  if (portText === undefined) return listenPort === 80;
  if (portText.length > 1 && portText.startsWith("0")) return false;
  const port = Number(portText);
  return port >= 1 && port <= 65_535 && port === listenPort;
}

/** The one Origin this API accepts: its own loopback origin, byte for byte. */
export function apiOrigin(listenPort: number): string {
  return `http://127.0.0.1:${listenPort}`;
}

export interface ApiServerOptions {
  token: string;
  hostname?: string;
  port?: number;
}

export interface ApiServerHandle {
  port: number;
  stop(): Promise<void>;
}

function presentedBearer(authorization: string | null): string | null {
  if (authorization === null) return null;
  const match = /^Bearer ([^ ]+)$/i.exec(authorization);
  return match?.[1] ?? null;
}

function jsonResponse(status: number, body: Readonly<Record<string, string>>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function createApiServer(options: ApiServerOptions): Promise<ApiServerHandle> {
  const hostname = options.hostname ?? "127.0.0.1";
  if (hostname !== "127.0.0.1") throw new ApiServerRefused("bind-refused");
  if (options.token === "") throw new ApiServerRefused("token-refused");
  const requestedPort = options.port ?? 0;

  let listenPort = requestedPort;
  const server = Bun.serve({
    hostname,
    port: requestedPort,
    development: false,
    fetch(req) {
      // The Host gate reads the header alone, before any URL work: a missing Host is refused here even
      // when the request target carries no authority to fall back on (M2).
      if (!parseHostHeader(req.headers.get("host"), listenPort)) {
        return jsonResponse(421, { error: "misdirected request" });
      }
      let url: URL;
      try {
        // The base supplies a scheme for path/query extraction only; it never feeds the Host gate.
        url = new URL(req.url, "http://127.0.0.1");
      } catch {
        return jsonResponse(400, { error: "bad request" });
      }
      const origin = req.headers.get("origin");
      if (origin !== null) {
        if (origin !== apiOrigin(listenPort))
          return jsonResponse(403, { error: "forbidden origin" });
      } else if (req.method !== "GET") {
        return jsonResponse(403, { error: "forbidden origin" });
      }
      if (url.searchParams.has("token")) return jsonResponse(401, { error: "unauthorized" });
      if (url.pathname === "/health") {
        return req.method === "GET"
          ? jsonResponse(200, { status: "ok" })
          : jsonResponse(405, { error: "method not allowed" });
      }
      const presented = presentedBearer(req.headers.get("authorization"));
      if (presented === null || !tokenMatches(presented, options.token)) {
        return jsonResponse(401, { error: "unauthorized" });
      }
      return jsonResponse(404, { error: "not found" });
    },
  });
  if (server.port === undefined) throw new ApiServerRefused("bind-refused");
  listenPort = server.port;
  return {
    port: server.port,
    stop: async () => {
      server.stop(true);
    },
  };
}

export type ApiStart =
  | { kind: "listening"; handle: ApiServerHandle }
  | { kind: "refused-token"; tokenKind: "missing" | "malformed" | "failure" }
  | { kind: "refused-environment" };

/**
 * The daemon start path behind the composition root: validates the supplied environment values, loads the
 * token (a typed refusal, never a socket, when it is missing or malformed), and starts the loopback server.
 * Process reads, output and signals stay in `main.ts` (A3, A9); this function decides and returns.
 */
export async function startApiServer(
  tokenFile: string | undefined,
  portText: string | undefined,
): Promise<ApiStart> {
  const portValue = portText ?? "0";
  if (
    tokenFile === undefined ||
    tokenFile === "" ||
    !/^[0-9]+$/.test(portValue) ||
    Number(portValue) > 65_535
  ) {
    return { kind: "refused-environment" };
  }
  const loaded = await loadApiToken(tokenFile);
  if (loaded.kind !== "ok") return { kind: "refused-token", tokenKind: loaded.kind };
  const handle = await createApiServer({ token: loaded.token, port: Number(portValue) });
  return { kind: "listening", handle };
}
