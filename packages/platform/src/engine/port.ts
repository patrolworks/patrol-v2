/** The container engine port: the local OCI layout, the installation namespace and the labelled lifecycle. */

/** A content pin: the SHA-256 of the local layout file, never a registry reference. */
export const DIGEST = /^sha256:[0-9a-f]{64}$/;
/** A registry-like reference: a named image, a host, a tag or a digest without the layout pin. */
export const REGISTRY_REF =
  /^(?:(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?\/|[a-z0-9-]+\/)|:(?!sha256:)[\w.-]+$|@/i;

export type EngineRefusalCode =
  | "registry-ref"
  | "digest"
  | "layout"
  | "namespace"
  | "env-file"
  | "residue"
  | "not-found"
  | "engine";

/** A typed engine refusal: the resource is never touched on a failed precondition (A5, A11). */
export class EngineRefusal extends Error {
  constructor(
    message: string,
    readonly code: EngineRefusalCode,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "EngineRefusal";
  }
}

export type Digest = string;
export type EngineResourceKind = "container" | "image" | "volume" | "network";
export type EngineResource = {
  name: string;
  namespace: string;
  kind: EngineResourceKind;
  labels: Readonly<Record<string, string>>;
};

export type EngineLoaded = { kind: "loaded"; image: string };
export type EngineCreated = { kind: "created"; ports: readonly PortMapping[] };
export type EngineStarted = { kind: "started"; ports: readonly PortMapping[] };
export type EngineHealth =
  | { kind: "ready" }
  | { kind: "starting" }
  | { kind: "failed"; detail: string };
export type EngineRun = { kind: "ok"; output: string };
export type EngineStopped = { kind: "stopped" };
export type EngineRemoved = { kind: "removed" };

export type PortMapping = { container: number; host: number };
export type CreateSpec = {
  name: string;
  image: string;
  digest: Digest;
  namespace: string;
  /** The secrets file, `0600`, passed to the engine as a file; never its values in argv. */
  envFile: string;
  ports: readonly PortMapping[];
};

export interface EnginePort {
  /** Loads a local OCI layout by its content digest; a registry reference or a digest mismatch refuses first. */
  load(layout: string, digest: Digest): Promise<EngineLoaded>;
  create(spec: CreateSpec): Promise<EngineCreated>;
  start(name: string, namespace: string): Promise<EngineStarted>;
  health(name: string, namespace: string): Promise<EngineHealth>;
  run(name: string, namespace: string, argv: readonly string[]): Promise<EngineRun>;
  stop(name: string, namespace: string): Promise<EngineStopped>;
  /** Removes only the labelled resources of the namespace and proves no residue before it reports success. */
  remove(name: string, namespace: string): Promise<EngineRemoved>;
  list(namespace: string): Promise<EngineResource[]>;
}

/** The label that marks every resource this installation created (the fixed-name class 16, A11). */
export const LABEL_NAMESPACE = "patrol.namespace";
export const LABEL_MANAGED = "patrol.managed";
export const LABEL_NAME = "patrol.name";
export const labelsFor = (namespace: string, name: string): Record<string, string> => ({
  [LABEL_NAMESPACE]: namespace,
  [LABEL_MANAGED]: "true",
  [LABEL_NAME]: name,
});

/** The digest is a content pin: `sha256:` and 64 lowercase hex. */
export function assertDigest(digest: string): Digest {
  if (!DIGEST.test(digest))
    throw new EngineRefusal("the engine digest is not a sha256 content pin", "digest");
  return digest;
}

/** The load's shared precondition: a local layout path and a content pin, never a registry reference. */
export function pinOf(layout: string, digest: string): { layout: string; digest: Digest } {
  assertDigest(digest);
  if (REGISTRY_REF.test(layout))
    throw new EngineRefusal(
      "the engine accepts a local layout, never a registry reference",
      "registry-ref",
    );
  return { layout, digest };
}
