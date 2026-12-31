// Bundled instead of ioredis only in the single-process desktop runtime.
// The cache is intentionally ephemeral: tokens, nonce claims and AI response
// frames should never be written into the product analytics database.
import { EventEmitter } from "node:events";

type Frame = [string, [string, string]];
type Entry = { value: string | Set<string> | Frame[] | number[]; expiry: number };
const keys = new Map<string, Entry>();
const subscriptions = new Map<string, Set<Redis>>();
const windows = new Map<string, { hits: number[]; at: number; tokens: number; ttl: number }>();
const leases = new Map<string, number>();

function item(key: string) {
  const row = keys.get(key);
  if (row && row.expiry <= Date.now()) {
    keys.delete(key);
    return;
  }
  return row;
}

function get(key: string) {
  const value = item(key)?.value;
  return typeof value === "string" ? value : null;
}

function put(key: string, value: Entry["value"], ttl = Infinity) {
  keys.set(key, { value, expiry: Date.now() + ttl * 1000 });
}

setInterval(() => {
  for (const key of keys.keys()) item(key);
  for (const [key, state] of windows) if (state.at + state.ttl <= Date.now()) windows.delete(key);
  for (const [key, until] of leases) if (until <= Date.now()) leases.delete(key);
}, 60_000).unref();

function reserve(key: string, ttl: number, cap: number, burst: number) {
  const now = Date.now();
  const state = windows.get(key) ?? { hits: [], at: now, tokens: cap, ttl };
  state.hits = state.hits.filter((time) => time > now - ttl);
  if (state.hits.length >= burst) return -1;
  let remaining = burst - state.hits.length - 1;
  if (burst > cap) {
    const tokens = Math.min(cap, state.tokens + (Math.max(now - state.at, 0) * cap) / ttl);
    if (tokens < 1) return -1;
    state.tokens = tokens - 1;
    remaining = Math.min(remaining, Math.floor(state.tokens));
  }
  state.hits.push(now);
  state.at = now;
  windows.set(key, state);
  return remaining;
}

function pressure(wait: string) {
  const samples = ((item(wait + ":pressure:writes")?.value as number[]) ?? []).slice().sort((a, b) => a - b);
  const p95 = samples[Math.ceil(samples.length * 0.95) - 1] ?? 0;
  const pending = leases.size;
  return [
    pending >= 100000 ? "full" : pending > 80000 ? "red" : pending > 40000 || p95 > 1500 ? "yellow" : "green",
    pending,
    String(p95),
  ];
}

// The desktop runtime uses synchronous atomic operations for the five fixed
// cache transactions in the API. No external scripts or Lua are executed.
function ingest(ids: string[], args: string[]) {
  const [token, hash, request, receipt, , priority] = args as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  if (hash) {
    const prior = get(request);
    if (prior && prior !== hash) return "conflict";
    const saved = get(receipt);
    if (saved) return saved;
    if (get(request + ":lock")) return null;
  }
  const fresh: string[] = [];
  for (const key of ids) {
    const old = get(key);
    if (old && old !== "1") return null;
    if (!old) fresh.push(key);
  }
  if (leases.size + fresh.length > (priority === "1" ? 100000 : 80000)) return "pressure";
  if (hash) {
    put(request, hash, 86400);
    put(request + ":lock", token, 60);
  }
  fresh.forEach((key, index) => {
    put(key, token, 60);
    leases.set(token + ":" + (index + 1), Date.now() + 60000);
  });
  return fresh;
}

function finish(ids: string[], args: string[]) {
  const [token, ok, request, receipt, result] = args as [string, string, string, string, string];
  if (request && get(request + ":lock") === token) {
    if (ok === "1") put(receipt, result, 86400);
    keys.delete(request + ":lock");
  }
  ids.forEach((key, index) => {
    leases.delete(token + ":" + (index + 1));
    if (get(key) === token) {
      if (ok === "1") put(key, "1", 259200);
      else keys.delete(key);
    }
  });
}

export class Redis extends EventEmitter {
  private channels = new Set<string>();
  duplicate() {
    return new Redis();
  }
  disconnect() {
    void this.unsubscribe(...this.channels);
    this.removeAllListeners();
  }
  async ping() {
    return "PONG";
  }
  async info() {
    return "used_memory:" + process.memoryUsage().heapUsed + "\r\nmaxmemory:0";
  }
  async llen() {
    return leases.size;
  }
  async subscribe(...names: string[]) {
    for (const key of names) {
      const group = subscriptions.get(key) ?? new Set<Redis>();
      group.add(this);
      subscriptions.set(key, group);
      this.channels.add(key);
    }
    return this.channels.size;
  }
  async unsubscribe(...names: string[]) {
    for (const key of names) {
      const group = subscriptions.get(key);
      group?.delete(this);
      if (!group?.size) subscriptions.delete(key);
      this.channels.delete(key);
    }
    return this.channels.size;
  }
  async publish(channel: string, value: string) {
    const group = subscriptions.get(channel);
    for (const listener of group ?? []) listener.emit("message", channel, value);
    return group?.size ?? 0;
  }
  async set(key: string, value: string, ...args: (number | string)[]) {
    if ((args.includes("NX") && item(key)) || (args.includes("XX") && !item(key))) return null;
    const ex = args.indexOf("EX");
    put(key, String(value), ex < 0 ? Infinity : Number(args[ex + 1]));
    return "OK";
  }
  async get(key: string) {
    return get(key);
  }
  async getdel(key: string) {
    const value = get(key);
    keys.delete(key);
    return value;
  }
  async mget(...ids: string[]) {
    return ids.map(get);
  }
  async del(...ids: string[]) {
    return ids.filter((id) => keys.delete(id)).length;
  }
  async incr(key: string) {
    const value = String(Number(get(key) ?? 0) + 1);
    keys.set(key, { value, expiry: item(key)?.expiry ?? Infinity });
    return Number(value);
  }
  async sadd(key: string, ...ids: string[]) {
    const values = (item(key)?.value as Set<string>) ?? new Set<string>();
    const count = values.size;
    ids.forEach((id) => values.add(id));
    put(key, values);
    return values.size - count;
  }
  async smembers(key: string) {
    return Array.from((item(key)?.value as Set<string>) ?? []);
  }
  async zrem(_key: string, ...ids: string[]) {
    return ids.filter((id) => leases.delete(id)).length;
  }
  async expire(key: string, ttl: number) {
    const row = item(key);
    if (!row) return 0;
    row.expiry = Date.now() + ttl * 1000;
    return 1;
  }
  async xrange(key: string, start: string, _end: string, _label: string, count: number) {
    return ((item(key)?.value as Frame[]) ?? [])
      .filter(([seq]) => parseInt(seq, 10) >= parseInt(start, 10))
      .slice(0, count);
  }
  async xrevrange(key: string, _end: string, _start: string, _label: string, count: number) {
    return ((item(key)?.value as Frame[]) ?? []).slice(-count).reverse();
  }
  multi() {
    return this.pipeline();
  }
  pipeline() {
    const ops: (() => unknown)[] = [];
    const chain = {
      set: (...args: Parameters<Redis["set"]>) => {
        ops.push(() => this.set(...args));
        return chain;
      },
      del: (...ids: string[]) => {
        ops.push(() => this.del(...ids));
        return chain;
      },
      expire: (key: string, ttl: number) => {
        ops.push(() => this.expire(key, ttl));
        return chain;
      },
      xadd: (key: string, seq: string, field: string, payload: string) => {
        ops.push(() => {
          const frames = (item(key)?.value as Frame[]) ?? [];
          if (frames.length && parseInt(frames.at(-1)![0], 10) >= parseInt(seq, 10))
            throw new Error("Repeated frame");
          frames.push([seq, [field, payload]]);
          put(key, frames);
          return seq;
        });
        return chain;
      },
      lpush: (key: string, n: number) => {
        ops.push(() => {
          const values = (item(key)?.value as number[]) ?? [];
          values.unshift(n);
          put(key, values);
          return values.length;
        });
        return chain;
      },
      ltrim: (key: string, lo: number, hi: number) => {
        ops.push(() => put(key, (item(key)?.value as number[]).slice(lo, hi + 1)));
        return chain;
      },
      exec: async () => (await Promise.all(ops.map((op) => op()))).map((value) => [null, value]),
    };
    return chain;
  }
  async eval(script: string, keyCount: number, ...values: (string | number)[]) {
    const ids = values.slice(0, keyCount).map(String);
    const args = values.slice(keyCount).map(String);
    const key = ids[0]!;
    if (script.includes("local fresh={}")) return ingest(ids, args);
    if (script.includes("local expiry=")) return finish(ids, args);
    if (script.includes("local level,pending=inspect")) return pressure(key);
    if (script.includes("local window, cap"))
      return reserve(key, Number(args[0]), Number(args[1]), Number(args[3] ?? args[1]));
    if (script.includes("redis.call('GET',KEYS[1]) == ARGV[1]")) {
      if (get(key) !== args[0]) return 0;
      if (!args[1]) keys.delete(key);
      else put(key, args[1], 86400);
      return 1;
    }
    if (script.includes("2500000") && key.startsWith("prodspan:watchdog:usd:")) {
      const next = Number(get(key) ?? 0) + Number(args[0]);
      if (next > 2500000) return 0;
      put(key, String(next), 172800);
      return 1;
    }
    throw Error("Unsupported local cache transaction");
  }
}
export default Redis;
