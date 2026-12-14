import { statSync } from "node:fs";
import { type Manifest, parseManifest, readEndpoints, writeEndpoints } from "@patrolworks/contract";
import { type Clock, type Digest, type EnginePort, EngineRefusal } from "@patrolworks/platform";

export type ReferenceCycleOptions = {
  engine: EnginePort;
  /** The local OCI layout file (a `docker save` tar) and its sha256 content pin. */
  layout: string;
  digest: Digest;
  manifest: Manifest;
  envFile: string;
  endpointPath: string;
  namespace: string;
  clock: Clock;
  name?: string;
  healthTimeoutMs?: number;
  pollMs?: number;
  runArgv?: readonly string[];
  /** The port the extension's API listens on inside the container. */
  containerPort?: number;
};

export type ReferenceEvidence = {
  image: string;
  digest: Digest;
  ports: readonly { container: number; host: number }[];
  healthPolls: number;
  endpoint: { path: string; mode: "0600"; url: string; provider: string; major: number };
  run: string;
  residue: 0;
  steps: readonly string[];
};

export type ReferenceCycleResult =
  | { kind: "ok"; evidence: ReferenceEvidence }
  | { kind: "refused"; code: string; reason: string };

const refused = (code: string, reason: string): ReferenceCycleResult => ({
  kind: "refused",
  code,
  reason,
});

/**
 * The reference cycle: the local OCI layout load, the durable install, the health proof, the private endpoint
 * file, the extension's native call, and the remove with zero residue. It stays in the orchestrator: the engine
 * port never imports the contract (A4b C1).
 */
export async function runReferenceCycle(
  options: ReferenceCycleOptions,
): Promise<ReferenceCycleResult> {
  const name = options.name ?? "reference";
  const containerPort = options.containerPort ?? 8080;
  const healthTimeoutMs = options.healthTimeoutMs ?? 15_000;
  const pollMs = options.pollMs ?? 50;
  const parsed = parseManifest(JSON.stringify(options.manifest));
  if (parsed.kind !== "ok") return refused("contract", `the reference manifest is ${parsed.kind}`);
  const offer = parsed.manifest.offers.find(
    (item) => item.kind === "telemetry" && item.name === "records" && item.version.startsWith("1."),
  );
  if (offer === undefined)
    return refused("contract", "the reference manifest does not offer telemetry/records 1.x");
  const steps: string[] = [];
  let created: { ports: readonly { container: number; host: number }[] } | null = null;
  let removed = false;
  try {
    const loaded = await options.engine.load(options.layout, options.digest);
    steps.push("load");
    const made = await options.engine.create({
      name,
      image: loaded.image,
      digest: options.digest,
      namespace: options.namespace,
      envFile: options.envFile,
      ports: [{ container: containerPort, host: 0 }],
    });
    created = made;
    steps.push("create");
    await options.engine.start(name, options.namespace);
    steps.push("start");
    const deadline = options.clock.now() + healthTimeoutMs;
    let polls = 0;
    let ready = false;
    for (;;) {
      polls += 1;
      const health = await options.engine.health(name, options.namespace);
      if (health.kind === "ready") {
        ready = true;
        break;
      }
      if (health.kind === "failed") return refused("health", health.detail);
      if (options.clock.now() > deadline) return refused("health", "the health probe timed out");
      await options.clock.sleep(pollMs);
    }
    if (!ready) return refused("health", "the health probe did not become ready");
    steps.push("health");
    const port = created.ports.find((item) => item.container === containerPort);
    if (port === undefined) return refused("endpoint", "the extension port was not published");
    const url = `http://127.0.0.1:${port.host}`;
    const written = await writeEndpoints(options.endpointPath, {
      version: 1,
      endpoints: [
        {
          kind: "telemetry",
          name: "records",
          provider: parsed.manifest.name,
          major: 1,
          url,
        },
      ],
    });
    if (written.kind !== "ok") return refused("endpoint", written.errors.join("; "));
    const read = await readEndpoints(options.endpointPath);
    if (read.kind !== "ok" || read.file.endpoints[0]?.url !== url)
      return refused("endpoint", "the endpoint file does not round-trip");
    if ((statSync(options.endpointPath).mode & 0o777) !== 0o600)
      return refused("endpoint", "the endpoint file is not 0600");
    steps.push("endpoint");
    const run = await options.engine.run(
      name,
      options.namespace,
      options.runArgv ?? ["reference", "records"],
    );
    if (run.kind !== "ok") return refused("run", "the reference call failed");
    steps.push("run");
    await options.engine.stop(name, options.namespace);
    steps.push("stop");
    await options.engine.remove(name, options.namespace);
    removed = true;
    steps.push("remove");
    const residue = await options.engine.list(options.namespace);
    if (residue.length > 0) return refused("residue", `${residue.length} resources survived`);
    return {
      kind: "ok",
      evidence: {
        image: loaded.image,
        digest: options.digest,
        ports: created.ports,
        healthPolls: polls,
        endpoint: {
          path: options.endpointPath,
          mode: "0600",
          url,
          provider: parsed.manifest.name,
          major: 1,
        },
        run: run.output,
        residue: 0,
        steps,
      },
    };
  } catch (error) {
    if (error instanceof EngineRefusal) return refused(error.code, error.message);
    return refused("engine", error instanceof Error ? error.message : String(error));
  } finally {
    if (!removed) {
      try {
        await options.engine.stop(name, options.namespace);
      } catch (error) {
        void error;
      }
      try {
        await options.engine.remove(name, options.namespace);
      } catch (error) {
        void error;
      }
    }
  }
}
