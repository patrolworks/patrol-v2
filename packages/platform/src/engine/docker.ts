import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readPrivateFile } from "../private.ts";
import { UNIT_PATH } from "../unit.ts";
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
  LABEL_MANAGED,
  LABEL_NAMESPACE,
  labelsFor,
  pinOf,
} from "./port.ts";

export type DockerEngineOptions = {
  /** The absolute docker executable, proven by the composition root; never resolved from the operator PATH. */
  binary: string;
  /** The declared engine environment (for example a DOCKER_HOST); the operator environment is never inherited. */
  env?: Readonly<Record<string, string>>;
};

type Done = { code: number; stdout: string; stderr: string };

const sha256 = (data: Uint8Array): string =>
  `sha256:${createHash("sha256").update(data).digest("hex")}`;

/** The Docker adapter: the local layout load, the labelled lifecycle and the residue proof; it never pulls. */
export class DockerEngine implements EnginePort {
  private readonly images = new Map<string, { image: string; id: string }>();
  private readonly containers = new Map<
    string,
    { image: string; ports: { container: number; host: number }[] }
  >();

  constructor(private readonly options: DockerEngineOptions) {}

  private command(args: readonly string[]): Done {
    const done = Bun.spawnSync([this.options.binary, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      stdin: "ignore",
      env: { PATH: UNIT_PATH, ...this.options.env },
    });
    return {
      code: done.exitCode ?? 1,
      stdout: done.stdout.toString(),
      stderr: done.stderr.toString(),
    };
  }

  private must(args: readonly string[]): string {
    const done = this.command(args);
    if (done.code !== 0)
      throw new EngineRefusal(
        `docker ${args[0]} failed: ${done.stderr.trim().slice(0, 200)}`,
        "engine",
      );
    return done.stdout.trim();
  }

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
    const output = this.must(["load", "-i", pin.layout]);
    const match = /Loaded image:\s*(.+)/.exec(output);
    if (match?.[1] === undefined)
      throw new EngineRefusal("docker load did not name the image", "engine");
    const image = match[1].trim();
    const id = this.must(["image", "inspect", image, "--format", "{{.Id}}"]);
    this.images.set(image, { image, id });
    return { kind: "loaded", image };
  }

  async create(spec: CreateSpec): Promise<EngineCreated> {
    assertDigest(spec.digest);
    const env = await readPrivateFile(spec.envFile);
    if (env.kind !== "ok") throw new EngineRefusal(`the env file is ${env.kind}`, "env-file");
    const known = this.images.get(spec.image);
    if (known === undefined)
      throw new EngineRefusal("the image was not loaded from a local layout", "not-found");
    // The image must still be the one the layout produced; no pull is ever attempted.
    const current = this.must(["image", "inspect", spec.image, "--format", "{{.Id}}"]);
    if (current !== known.id) throw new EngineRefusal("the local image changed", "digest");
    const container = `${spec.namespace}-${spec.name}`;
    const args = ["create", "--pull", "never", "--name", container];
    for (const [key, value] of Object.entries(labelsFor(spec.namespace, spec.name)))
      args.push("--label", `${key}=${value}`);
    args.push("--env-file", spec.envFile);
    for (const port of spec.ports) args.push("--publish", `127.0.0.1:0:${port.container}`);
    args.push(spec.image);
    this.must(args);
    const ports = spec.ports.map((port) => ({ container: port.container, host: 0 }));
    this.containers.set(`${spec.namespace}/${spec.name}`, { image: spec.image, ports });
    return { kind: "created", ports };
  }

  async start(name: string, namespace: string): Promise<EngineStarted> {
    const container = this.containerName(name, namespace);
    this.must(["start", container]);
    return { kind: "started", ports: this.publishedPorts(container) };
  }

  async health(name: string, namespace: string): Promise<EngineHealth> {
    const status = this.must([
      "inspect",
      "--format",
      "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}",
      this.containerName(name, namespace),
    ]);
    if (status === "healthy" || status === "running") return { kind: "ready" };
    if (status === "starting" || status === "created") return { kind: "starting" };
    return { kind: "failed", detail: status };
  }

  async run(name: string, namespace: string, argv: readonly string[]): Promise<EngineRun> {
    const output = this.must(["exec", this.containerName(name, namespace), ...argv]);
    return { kind: "ok", output };
  }

  async stop(name: string, namespace: string): Promise<EngineStopped> {
    const done = this.command(["stop", this.containerName(name, namespace)]);
    if (done.code !== 0 && !/No such container/i.test(done.stderr))
      throw new EngineRefusal("docker stop failed", "engine");
    return { kind: "stopped" };
  }

  async remove(name: string, namespace: string): Promise<EngineRemoved> {
    const key = `${namespace}/${name}`;
    const tracked = this.containers.get(key);
    const container = this.containerName(name, namespace);
    // Prove the ownership label right before the remove; a foreign container is never touched (A11, C3).
    const label = this.command([
      "inspect",
      "--format",
      `{{index .Config.Labels "${LABEL_NAMESPACE}"}}`,
      container,
    ]);
    if (label.code !== 0) throw new EngineRefusal("the container does not exist", "not-found");
    if (label.stdout.trim() !== namespace)
      throw new EngineRefusal("the container is not labelled for this namespace", "namespace");
    const done = this.command(["rm", "-f", container]);
    if (done.code !== 0 && !/No such container/i.test(done.stderr))
      throw new EngineRefusal("docker rm failed", "engine");
    if (tracked !== undefined) {
      this.containers.delete(key);
      const inUse = [...this.containers.values()].some((item) => item.image === tracked.image);
      if (!inUse) {
        const image = this.command(["image", "rm", tracked.image]);
        if (image.code !== 0)
          throw new EngineRefusal("the local image survived the remove", "residue");
      }
    }
    const residue = await this.list(namespace);
    if (residue.length > 0)
      throw new EngineRefusal("the namespace still holds resources", "residue");
    return { kind: "removed" };
  }

  async list(namespace: string): Promise<EngineResource[]> {
    const names = this.must([
      "ps",
      "-a",
      "--filter",
      `label=${LABEL_NAMESPACE}=${namespace}`,
      "--format",
      "{{.Names}}",
    ]);
    const volumes = this.must([
      "volume",
      "ls",
      "--filter",
      `label=${LABEL_NAMESPACE}=${namespace}`,
      "--format",
      "{{.Name}}",
    ]);
    const networks = this.must([
      "network",
      "ls",
      "--filter",
      `label=${LABEL_NAMESPACE}=${namespace}`,
      "--format",
      "{{.Name}}",
    ]);
    const resources: EngineResource[] = [];
    for (const [kind, text] of [
      ["container", names],
      ["volume", volumes],
      ["network", networks],
    ] as const)
      for (const line of text.split("\n")) {
        const value = line.trim();
        if (value !== "")
          resources.push({
            name: value,
            namespace,
            kind,
            labels: { [LABEL_NAMESPACE]: namespace, [LABEL_MANAGED]: "true" },
          });
      }
    return resources;
  }

  /** The host ports Docker assigned once the container is started. */
  private publishedPorts(container: string): { container: number; host: number }[] {
    const raw = this.must(["inspect", "--format", "{{json .NetworkSettings.Ports}}", container]);
    const ports: { container: number; host: number }[] = [];
    try {
      const parsed = JSON.parse(raw) as Record<string, { HostPort?: string }[] | null>;
      for (const [key, values] of Object.entries(parsed)) {
        const containerPort = Number(key.split("/")[0]);
        const host = Number(values?.[0]?.HostPort ?? "");
        if (Number.isInteger(containerPort) && Number.isInteger(host) && host > 0)
          ports.push({ container: containerPort, host });
      }
    } catch (error) {
      throw new EngineRefusal("docker did not report the published ports", "engine", {
        cause: error,
      });
    }
    return ports;
  }

  private containerName(name: string, namespace: string): string {
    return `${namespace}-${name}`;
  }
}
