import type { BoardReader, CardSummary } from "@patrolworks/orchestrator";
import { type Check, redactAndTrim, type SecretSource } from "@patrolworks/platform";
import { ensureApiToken, tokenMatches } from "./api-token.ts";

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

export type ApiDoctorProvider = () => Promise<readonly Check[]>;

export interface ApiServerOptions {
  token: string;
  hostname?: string;
  port?: number;
  /** The board read port; until the real reader lands (F1b) the daemon leaves this unwired and the board routes answer 503 explicitly. */
  board?: BoardReader | undefined;
  doctor?: ApiDoctorProvider | undefined;
  reasonSecrets?: SecretSource | undefined;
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

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function eventStream(board: BoardReader, cursorText: string): Response {
  let last = Number(cursorText);
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  let inFlight = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder();
      const pump = async (): Promise<void> => {
        if (inFlight || closed) return;
        inFlight = true;
        try {
          const events = await board.eventsSince(last);
          for (const event of events) {
            last = event.cursor;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          }
        } catch {
          closed = true;
          if (timer !== undefined) clearInterval(timer);
          try {
            controller.close();
          } catch {
            // The peer already closed the stream; `closed` above already records the teardown state.
            closed = true;
          }
        } finally {
          inFlight = false;
        }
      };
      void pump();
      // The port is pull-only in F1, so the live tail polls it; disconnect (cancel) clears the timer.
      timer = setInterval(() => {
        void pump();
      }, 250);
    },
    cancel() {
      closed = true;
      if (timer !== undefined) clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
  });
}

const MAX_BLOCKED_REASON_CHARS = 512;

async function protectReasons(
  cards: readonly CardSummary[],
  { token, reasonSecrets }: ApiServerOptions,
): Promise<readonly CardSummary[]> {
  if (!cards.some((card) => card.blockedReason !== undefined)) return cards;
  const read = await reasonSecrets?.read();
  if (read?.kind === "failure") throw new Error("reason redaction unavailable");
  const secrets = read?.kind === "values" ? [token, ...read.values] : [token];
  return cards.map((card) =>
    card.blockedReason === undefined
      ? card
      : {
          ...card,
          blockedReason: redactAndTrim(card.blockedReason, secrets, MAX_BLOCKED_REASON_CHARS),
        },
  );
}

async function routeRequest(req: Request, url: URL, options: ApiServerOptions): Promise<Response> {
  const { board, doctor } = options;
  const pathname = url.pathname;
  const cardMatch = /^\/cards\/([^/]+)$/.exec(pathname);
  const known =
    pathname === "/board" || pathname === "/doctor" || pathname === "/events" || cardMatch !== null;
  if (!known) return jsonResponse(404, { error: "not found" });
  if (req.method !== "GET") return jsonResponse(405, { error: "method not allowed" });
  try {
    if (pathname === "/board") {
      if (board === undefined) return jsonResponse(503, { error: "board unavailable" });
      return jsonResponse(200, { cards: await protectReasons(await board.board(), options) });
    }
    if (cardMatch !== null) {
      if (board === undefined) return jsonResponse(503, { error: "board unavailable" });
      let id: string;
      try {
        id = decodeURIComponent(cardMatch[1] ?? "");
      } catch {
        return jsonResponse(404, { error: "not found" });
      }
      const card = await board.show(id);
      if (card === null) return jsonResponse(404, { error: "not found" });
      const [protectedCard] = await protectReasons([card], options);
      return jsonResponse(200, protectedCard);
    }
    if (pathname === "/doctor") {
      if (doctor === undefined) return jsonResponse(503, { error: "doctor unavailable" });
      return jsonResponse(200, { checks: await doctor() });
    }
    if (board === undefined) return jsonResponse(503, { error: "board unavailable" });
    const cursorText = url.searchParams.get("cursor") ?? "0";
    if (!/^\d+$/.test(cursorText)) return jsonResponse(400, { error: "bad request" });
    return eventStream(board, cursorText);
  } catch {
    return jsonResponse(500, { error: "internal error" });
  }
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
      return routeRequest(req, url, options);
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
  | { kind: "refused-token"; tokenKind: "malformed" | "failure" }
  | { kind: "refused-environment" };

/**
 * The daemon start path behind the composition root: validates the supplied environment values first (no
 * token is created for a refused environment), then ensures the token — created once with O_EXCL 0600 on
 * first start, reused after; a malformed or unreadable file is a typed refusal and is never overwritten —
 * and starts the loopback server. Process reads, output and signals stay in `main.ts` (A3, A9); this
 * function decides and returns.
 */
export async function startApiServer(
  tokenFile: string | undefined,
  portText: string | undefined,
  deps?: Pick<ApiServerOptions, "doctor" | "board" | "reasonSecrets">,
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
  const ensured = await ensureApiToken(tokenFile);
  if (ensured.kind !== "ok") return { kind: "refused-token", tokenKind: ensured.kind };
  const handle = await createApiServer({
    token: ensured.token,
    port: Number(portValue),
    doctor: deps?.doctor,
    board: deps?.board,
    reasonSecrets: deps?.reasonSecrets,
  });
  return { kind: "listening", handle };
}
