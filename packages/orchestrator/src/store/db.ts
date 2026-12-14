import { Database, type SQLQueryBindings } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type StoreRefusalCode = "read-only" | "closed" | "absent" | "sync" | "backup-exists";

/** A typed store refusal; the caller decides on the state, never on a SQLite message (A5). */
export class StoreRefusal extends Error {
  constructor(
    message: string,
    readonly code: StoreRefusalCode,
  ) {
    super(message);
    this.name = "StoreRefusal";
  }
}

/** Positional parameters: `?` placeholders, one statement per call. */
export type Querier = {
  get<T>(sql: string, ...params: SQLQueryBindings[]): T | null;
  all<T>(sql: string, ...params: SQLQueryBindings[]): T[];
  /** The number of rows the statement changed. */
  run(sql: string, ...params: SQLQueryBindings[]): number;
};

export type Lease = { round: string; owner: string; until: number };

export type OpenOptions = {
  readonly?: boolean;
  /** The migration's applied_at, passed by the caller; the store reads no clock. */
  nowMs?: number;
};

export type Migration = { version: number; name: string; sql: string };

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "0001_init",
    sql: `
create table cards (
  id text primary key,
  repo text not null,
  title text not null,
  state text not null check (state in ('idle','dispatch','running','awaiting_ci','awaiting_approval','ready','blocked','done','discarded','cancelled','accepted')),
  stage text not null,
  round integer not null default 0,
  updated_at_ms integer not null,
  created_at_ms integer not null
);
create index cards_updated_idx on cards (updated_at_ms desc, id asc);
create table rounds (
  id text primary key,
  card_id text not null references cards(id),
  state text not null,
  lease_owner text,
  lease_until integer,
  attempt integer not null default 0,
  created_at_ms integer not null
);
create table turns (
  id text primary key,
  round_id text not null references rounds(id),
  dispatch_key text not null unique,
  state text not null,
  result_json text,
  created_at_ms integer not null
);
create table events (
  seq integer primary key autoincrement,
  card_id text not null,
  kind text not null,
  at_ms integer not null
);
create table outbox (
  id text primary key,
  kind text not null,
  payload text not null,
  created_at_ms integer not null,
  sent_at_ms integer
);
create table counters (
  key text primary key,
  value integer not null
);
`,
  },
  {
    version: 2,
    name: "0002_reconcile",
    sql: `
alter table cards add column brief text not null default '';
alter table cards add column base_sha text not null default '';
alter table cards add column blocked_reason text;
alter table rounds add column stage text not null default 'spec';
alter table rounds add column slot text not null default 'A';
alter table rounds add column infra_retry integer not null default 0;
create unique index rounds_card_stage_attempt on rounds (card_id, stage, attempt);
alter table turns add column stage text not null default 'spec';
alter table turns add column candidate text not null default 'A';
alter table turns add column infra_retry integer not null default 0;
alter table turns add column result_status text;
alter table turns add column sandbox text;
alter table turns add column pid integer;
alter table turns add column identity text;
create table requests (
  id text primary key,
  kind text not null,
  payload text not null,
  result text not null,
  applied_at_ms integer not null,
  created_at_ms integer not null
);
create index events_card_seq on events (card_id, seq);
`,
  },
  {
    version: 3,
    name: "0003_problems",
    sql: `
create table problems (
  id integer primary key autoincrement,
  failure_class text not null,
  cause text not null check (cause in ('absent','weak','not_delivered','violated')),
  card_id text not null,
  sha text,
  source text not null,
  replay_key text not null unique,
  occurred_at text not null
);
create index problems_by_class on problems (failure_class, id);
`,
  },
  {
    version: 4,
    name: "0004_improvement_cards",
    sql: `
create table improvement_cards (
  id text primary key,
  failure_class text not null,
  first_problem_id text not null,
  status text not null check (status in ('queued')),
  created_at_ms integer not null
);
create unique index improvement_cards_one_queued_per_class
  on improvement_cards (failure_class) where status = 'queued';
`,
  },
];

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

const umaskFiles = (path: string): void => {
  for (const suffix of ["", "-wal", "-shm"]) {
    const candidate = `${path}${suffix}`;
    if (existsSync(candidate)) chmodSync(candidate, 0o600);
  }
};

/**
 * The SQLite store: one writer per database, a synchronous transaction per call, a read-only handle that neither
 * creates the file nor migrates, and a typed refusal for every write outside the writer (A5, A19).
 */
export class Store {
  private readonly db: Database;
  private readonly writable: boolean;
  private inTransaction = false;
  private closed = false;

  constructor(path: string, options: OpenOptions = {}) {
    this.writable = options.readonly !== true;
    if (!this.writable) {
      if (!existsSync(path)) throw new StoreRefusal("the store does not exist", "absent");
      this.db = new Database(path, { readonly: true });
      return;
    }
    const dir = dirname(path);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    this.db = new Database(path, { create: true });
    chmodSync(path, 0o600);
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("PRAGMA busy_timeout = 5000");
    this.db.run("PRAGMA synchronous = NORMAL");
    this.db.run("PRAGMA foreign_keys = ON");
    this.migrate(options.nowMs ?? 0);
    umaskFiles(path);
  }

  get readonly(): boolean {
    return !this.writable;
  }

  get q(): Querier {
    return {
      get: <T>(sql: string, ...params: SQLQueryBindings[]): T | null => {
        this.assertReadable();
        return (this.db.query(sql).get(...params) as T | undefined) ?? null;
      },
      all: <T>(sql: string, ...params: SQLQueryBindings[]): T[] => {
        this.assertReadable();
        return this.db.query(sql).all(...params) as T[];
      },
      run: (sql: string, ...params: SQLQueryBindings[]): number => {
        this.assertWritable();
        return this.db.query(sql).run(...params).changes;
      },
    };
  }

  private assertReadable(): void {
    if (this.closed) throw new StoreRefusal("the store is closed", "closed");
  }

  private assertWritable(): void {
    this.assertReadable();
    if (!this.writable) throw new StoreRefusal("the store is read-only", "read-only");
  }

  /** One synchronous transaction, `BEGIN IMMEDIATE` for the writer; a nested call joins the outer one. */
  tx<T>(body: () => T): T {
    this.assertWritable();
    if (this.inTransaction) return body();
    this.inTransaction = true;
    this.db.run("BEGIN IMMEDIATE");
    const rollback = (cause: unknown): never => {
      try {
        this.db.run("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError(
          [cause, rollbackError],
          "the store transaction failed and its rollback failed",
        );
      }
      throw cause;
    };
    const value: T = (() => {
      try {
        return body();
      } catch (error) {
        this.inTransaction = false;
        return rollback(error);
      }
    })();
    if (isThenable(value)) {
      this.inTransaction = false;
      rollback(new StoreRefusal("a store transaction must be synchronous", "sync"));
    }
    try {
      this.db.run("COMMIT");
    } catch (error) {
      this.inTransaction = false;
      rollback(error);
    }
    this.inTransaction = false;
    return value;
  }

  /** Applies the forward migrations; the DDL and the version row commit together (T15). */
  private migrate(nowMs: number): void {
    this.tx(() => {
      this.db.run(
        "create table if not exists schema_migrations (version integer primary key, name text not null, applied_at integer not null)",
      );
      const row = this.db
        .query("select coalesce(max(version), 0) as version from schema_migrations")
        .get() as { version: number };
      for (const migration of MIGRATIONS) {
        if (migration.version <= row.version) continue;
        this.db.exec(migration.sql);
        this.db
          .query("insert into schema_migrations (version, name, applied_at) values (?, ?, ?)")
          .run(migration.version, migration.name, nowMs);
      }
    });
  }

  /**
   * Claims a round with one conditional statement. The lease is fencing: an owner whose lease expired or was
   * reclaimed cannot renew it (the `lease_owner` predicate fails).
   */
  claimRound(id: string, owner: string, ttlMs: number, nowMs: number): Lease | null {
    return this.tx(() => {
      const row = this.db
        .query(
          "update rounds set lease_owner = ?, lease_until = ? where id = ? and (lease_owner is null or lease_until <= ? or lease_owner = ?) returning id, lease_owner, lease_until",
        )
        .get(owner, nowMs + ttlMs, id, nowMs, owner) as {
        lease_owner: string;
        lease_until: number;
      } | null;
      return row === null ? null : { round: id, owner: row.lease_owner, until: row.lease_until };
    });
  }

  /** Renews only for the owner whose lease is still live; a reclaimed owner gets false. */
  renewLease(id: string, owner: string, ttlMs: number, nowMs: number): boolean {
    return this.tx(
      () =>
        this.db
          .query(
            "update rounds set lease_until = ? where id = ? and lease_owner = ? and lease_until > ?",
          )
          .run(nowMs + ttlMs, id, owner, nowMs).changes === 1,
    );
  }

  /** Releases only the owner's lease; a stale owner cannot release the new one. */
  releaseLease(id: string, owner: string): boolean {
    return this.tx(
      () =>
        this.db
          .query(
            "update rounds set lease_owner = null, lease_until = null where id = ? and lease_owner = ?",
          )
          .run(id, owner).changes === 1,
    );
  }

  /**
   * A private backup: the destination must not exist; SQLite creates it under a 077 umask, so it is 0600 from
   * creation; the restore opens it with a new read-only handle.
   */
  backup(path: string): void {
    this.assertWritable();
    if (existsSync(path)) throw new StoreRefusal("the backup destination exists", "backup-exists");
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    chmodSync(dirname(path), 0o700);
    const previous = process.umask(0o077);
    try {
      this.db.exec(`VACUUM INTO '${path.replaceAll("'", "''")}'`);
    } finally {
      process.umask(previous);
    }
    chmodSync(path, 0o600);
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }
}

export function openStore(path: string, options: OpenOptions = {}): Store {
  return new Store(path, options);
}
