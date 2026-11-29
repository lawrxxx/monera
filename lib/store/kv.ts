import "server-only";
import { Redis } from "@upstash/redis";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Minimal persistence interface. Two drivers:
 *  - "redis": Upstash Redis over REST, provisioned from the Vercel Marketplace
 *    (env KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL/TOKEN).
 *  - "file": a JSON file under .data/ for local development. On Vercel, where
 *    the filesystem is read-only, it falls back to /tmp and is NOT durable;
 *    `storageInfo().durable` reports that so the UI can say so.
 */
export interface KV {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, opts?: { ttlSeconds?: number }): Promise<void>;
  /** Set only if absent. Returns true when this call created the key. */
  setNX(key: string, value: unknown, ttlSeconds: number): Promise<boolean>;
  del(key: string): Promise<void>;
  lpush(key: string, value: unknown, maxLen?: number): Promise<void>;
  lrange<T>(key: string, start: number, stop: number): Promise<T[]>;
  sadd(key: string, member: string): Promise<void>;
  smembers(key: string): Promise<string[]>;
  srem(key: string, member: string): Promise<void>;
  /** Atomic increment; the TTL is set when the key is created. */
  incr(key: string, ttlSeconds: number): Promise<number>;
}

function redisEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token } : null;
}

class RedisKV implements KV {
  constructor(private r: Redis) {}
  async get<T>(key: string) {
    return ((await this.r.get<T>(key)) ?? null) as T | null;
  }
  async set(key: string, value: unknown, opts?: { ttlSeconds?: number }) {
    if (opts?.ttlSeconds) await this.r.set(key, value, { ex: opts.ttlSeconds });
    else await this.r.set(key, value);
  }
  async setNX(key: string, value: unknown, ttlSeconds: number) {
    return (await this.r.set(key, value, { nx: true, ex: ttlSeconds })) === "OK";
  }
  async del(key: string) {
    await this.r.del(key);
  }
  async lpush(key: string, value: unknown, maxLen = 500) {
    await this.r.lpush(key, value);
    await this.r.ltrim(key, 0, maxLen - 1);
  }
  async lrange<T>(key: string, start: number, stop: number) {
    return (await this.r.lrange<T>(key, start, stop)) as T[];
  }
  async sadd(key: string, member: string) {
    await this.r.sadd(key, member);
  }
  async smembers(key: string) {
    return (await this.r.smembers(key)) as string[];
  }
  async srem(key: string, member: string) {
    await this.r.srem(key, member);
  }
  async incr(key: string, ttlSeconds: number) {
    const n = await this.r.incr(key);
    if (n === 1) await this.r.expire(key, ttlSeconds);
    return n;
  }
}

type FileData = {
  kv: Record<string, { v: unknown; exp?: number }>;
  lists: Record<string, unknown[]>;
  sets: Record<string, string[]>;
};

class FileKV implements KV {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private file: string) {}

  private async load(): Promise<FileData> {
    try {
      return JSON.parse(await fs.readFile(this.file, "utf8")) as FileData;
    } catch {
      return { kv: {}, lists: {}, sets: {} };
    }
  }
  private async save(d: FileData) {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(d));
    await fs.rename(tmp, this.file);
  }
  /** Serialise every operation in this process so read-modify-write is atomic locally. */
  private op<T>(fn: (d: FileData) => T | Promise<T>, write: boolean): Promise<T> {
    const run = this.chain.then(async () => {
      const d = await this.load();
      const out = await fn(d);
      if (write) await this.save(d);
      return out;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }
  private live(d: FileData, key: string) {
    const e = d.kv[key];
    if (!e) return undefined;
    if (e.exp && e.exp < Date.now()) {
      delete d.kv[key];
      return undefined;
    }
    return e;
  }
  get<T>(key: string) {
    return this.op((d) => (this.live(d, key)?.v ?? null) as T | null, false);
  }
  set(key: string, value: unknown, opts?: { ttlSeconds?: number }) {
    return this.op((d) => {
      d.kv[key] = { v: structuredClone(value), exp: opts?.ttlSeconds ? Date.now() + opts.ttlSeconds * 1000 : undefined };
    }, true);
  }
  setNX(key: string, value: unknown, ttlSeconds: number) {
    return this.op((d) => {
      if (this.live(d, key)) return false;
      d.kv[key] = { v: structuredClone(value), exp: Date.now() + ttlSeconds * 1000 };
      return true;
    }, true);
  }
  del(key: string) {
    return this.op((d) => {
      delete d.kv[key];
    }, true);
  }
  lpush(key: string, value: unknown, maxLen = 500) {
    return this.op((d) => {
      const l = (d.lists[key] ??= []);
      l.unshift(structuredClone(value));
      if (l.length > maxLen) l.length = maxLen;
    }, true);
  }
  lrange<T>(key: string, start: number, stop: number) {
    return this.op((d) => {
      const l = (d.lists[key] ?? []) as T[];
      return l.slice(start, stop < 0 ? undefined : stop + 1);
    }, false);
  }
  sadd(key: string, member: string) {
    return this.op((d) => {
      const s = new Set(d.sets[key] ?? []);
      s.add(member);
      d.sets[key] = [...s];
    }, true);
  }
  smembers(key: string) {
    return this.op((d) => [...(d.sets[key] ?? [])], false);
  }
  srem(key: string, member: string) {
    return this.op((d) => {
      d.sets[key] = (d.sets[key] ?? []).filter((m) => m !== member);
    }, true);
  }
  incr(key: string, ttlSeconds: number) {
    return this.op((d) => {
      const e = this.live(d, key);
      const n = (typeof e?.v === "number" ? e.v : 0) + 1;
      d.kv[key] = { v: n, exp: e?.exp ?? Date.now() + ttlSeconds * 1000 };
      return n;
    }, true);
  }
}

let instance: KV | null = null;
let info: { driver: "redis" | "file"; durable: boolean } = { driver: "file", durable: false };

export function kv(): KV {
  if (instance) return instance;
  const env = redisEnv();
  if (env) {
    instance = new RedisKV(new Redis({ url: env.url, token: env.token }));
    info = { driver: "redis", durable: true };
  } else {
    const onVercel = Boolean(process.env.VERCEL);
    const file = onVercel ? "/tmp/monera-store.json" : path.join(process.cwd(), ".data", "store.json");
    instance = new FileKV(file);
    info = { driver: "file", durable: !onVercel };
  }
  return instance;
}

export function storageInfo() {
  kv();
  return info;
}

/** Test hook: swap in an isolated file store. */
export function __setKVForTests(k: KV) {
  instance = k;
}
export function createFileKV(file: string): KV {
  return new FileKV(file);
}
