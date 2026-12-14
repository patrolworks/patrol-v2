import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  assertDigest,
  type CreateSpec,
  type Digest,
  type EngineCreated,
  type EngineHealth,
  type EngineLoaded,
  type EnginePort,
  EngineRefusal,
  type EngineRemoved,
  type EngineResource,
  type EngineRun,
  type EngineStarted,
  type EngineStopped,
  labelsFor,
  pinOf,
  readPrivateFile,
} from "@patrolworks/platform";

type Group = {
  image: string;
  digest: Digest;
  container: string;
  namespace: string;
  ports: { container: number; host: number }[];
  started: boolean;
  health: number;
};

const sha256 = (data: Uint8Array): string =>
  `sha256:${createHash("sha256").update(data).digest("hex")}`;

/** The in-memory engine: the same lifecycle, labels, refusals and residue proof as the real adapters. */
export class FakeEngine implements EnginePort {
  private readonly layouts = new Map<Digest, { image: string; file: string }>();
  private readonly groups = new Map<string, Group>();
  private nextPort = 4311;
  /** The negative-proof fixture: a stray resource the remove must not hide. */
  residue = false;
  /** How many health polls stay `starting` before `ready`. */
  healthPolls = 1;
  readonly runs: { name: string; namespace: string; argv: readonly string[] }[] = [];

  async load(layout: string, digest: Digest): Promise<EngineLoaded> {
    const pin = pinOf(layout, digest);
    let data: Uint8Array;
    try {
      data = new Uint8Array(readFileSync(pin.layout));
    } catch (error) {
      throw new EngineRefusal("the layout cannot be read", "layout", { cause: error });
    }
    if (sha256(data) !== pin.digest)
      throw new EngineRefusal("the layout does not match its digest", "digest");
    const image = `patrol/reference:${pin.digest.slice(7, 19)}`;
    this.layouts.set(pin.digest, { image, file: pin.layout });
    return { kind: "loaded", image };
  }

  async create(spec: CreateSpec): Promise<EngineCreated> {
    assertDigest(spec.digest);
    const loaded = this.layouts.get(spec.digest);
    if (loaded === undefined || loaded.image !== spec.image)
      throw new EngineRefusal("the image was not loaded from a local layout", "not-found");
    if (spec.namespace.trim() === "")
      throw new EngineRefusal("the namespace is empty", "namespace");
    if (this.groups.has(`${spec.namespace}/${spec.name}`))
      throw new EngineRefusal("the instance already exists", "engine");
    const env = await readPrivateFile(spec.envFile);
    if (env.kind !== "ok") throw new EngineRefusal(`the env file is ${env.kind}`, "env-file");
    const ports = spec.ports.map((port) => ({ container: port.container, host: this.nextPort++ }));
    this.groups.set(`${spec.namespace}/${spec.name}`, {
      image: spec.image,
      digest: spec.digest,
      container: `${spec.namespace}-${spec.name}`,
      namespace: spec.namespace,
      ports,
      started: false,
      health: 0,
    });
    return { kind: "created", ports };
  }

  async start(name: string, namespace: string): Promise<EngineStarted> {
    const group = this.group(name, namespace);
    group.started = true;
    return { kind: "started", ports: group.ports };
  }

  async health(name: string, namespace: string): Promise<EngineHealth> {
    const group = this.group(name, namespace);
    group.health += 1;
    if (!group.started) return { kind: "starting" };
    return group.health >= this.healthPolls ? { kind: "ready" } : { kind: "starting" };
  }

  async run(name: string, namespace: string, argv: readonly string[]): Promise<EngineRun> {
    const group = this.group(name, namespace);
    if (!group.started) throw new EngineRefusal("the instance is not started", "engine");
    this.runs.push({ name, namespace, argv });
    return { kind: "ok", output: "records: []" };
  }

  async stop(name: string, namespace: string): Promise<EngineStopped> {
    this.group(name, namespace).started = false;
    return { kind: "stopped" };
  }

  async remove(name: string, namespace: string): Promise<EngineRemoved> {
    this.group(name, namespace);
    this.groups.delete(`${namespace}/${name}`);
    if (this.residue) throw new EngineRefusal("a resource survived the remove", "residue");
    if ((await this.list(namespace)).length > 0)
      throw new EngineRefusal("the namespace still holds resources", "residue");
    return { kind: "removed" };
  }

  async list(namespace: string): Promise<EngineResource[]> {
    return [...this.groups.values()]
      .filter((group) => group.namespace === namespace)
      .map((group) => ({
        name: group.container,
        namespace: group.namespace,
        kind: "container" as const,
        labels: labelsFor(group.namespace, group.container),
      }));
  }

  /** The lifecycle for a foreign namespace the remove must never touch. */
  foreign(namespace: string, name: string, image = "foreign"): void {
    this.groups.set(`${namespace}/${name}`, {
      image,
      digest: `sha256:${"0".repeat(64)}`,
      container: `${namespace}-${name}`,
      namespace,
      ports: [],
      started: true,
      health: 99,
    });
  }

  private group(name: string, namespace: string): Group {
    const group = this.groups.get(`${namespace}/${name}`);
    if (group === undefined) throw new EngineRefusal("the instance does not exist", "not-found");
    return group;
  }
}
