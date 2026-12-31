// Desktop-only esbuild substitute for external BullMQ. Process the original
// workers locally, with serialized ingestion. The caller of an import waits
// until flush() has committed it so a quit cannot lose acknowledged data.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

type Retain = number | boolean | { age?: number; count?: number };
type Options = {
  jobId?: string;
  deduplication?: { id: string };
  attempts?: number;
  backoff?: { type?: string; delay: number };
  removeOnComplete?: Retain;
  removeOnFail?: Retain;
};
type Config = { prefix: string; defaultJobOptions?: Options };
type Job = {
  id: string;
  name: string;
  data: unknown;
  opts: Options;
  attemptsMade: number;
  returnvalue?: unknown;
  state: "waiting" | "active" | "completed" | "failed";
  getState: () => Promise<string>;
  expiry: number;
};
export class UnrecoverableError extends Error {}
const workers = new Map<string, Worker>();

export class Worker extends EventEmitter {
  private key: string;
  private running = true;
  private pending = Promise.resolve();
  constructor(
    name: string,
    private perform: (job: Job) => Promise<unknown>,
    options: Config,
  ) {
    super();
    this.key = options.prefix + ":" + name;
    workers.set(this.key, this);
  }
  async run(job: Job) {
    const run = this.pending.then(async () => {
      job.state = "active";
      for (;;) {
        try {
          job.returnvalue = await this.perform(job);
          job.state = "completed";
          return;
        } catch (error) {
          job.attemptsMade++;
          this.emit("failed", job, error);
          if (
            !this.running ||
            error instanceof UnrecoverableError ||
            job.attemptsMade >= (job.opts.attempts ?? 1)
          ) {
            job.state = "failed";
            throw error;
          }
          const backoff = job.opts.backoff;
          if (backoff)
            await delay(backoff.delay * (backoff.type === "exponential" ? 2 ** (job.attemptsMade - 1) : 1));
        }
      }
    });
    this.pending = run.catch(() => {});
    return run;
  }
  async close() {
    this.running = false;
    workers.delete(this.key);
    await this.pending;
  }
}

export class Queue extends EventEmitter {
  private jobs = new Map<string, Job>();
  private key: string;
  private pending = new Map<string, Promise<void>>();
  constructor(
    private name: string,
    private options: Config,
  ) {
    super();
    this.key = options.prefix + ":" + name;
  }
  toKey(suffix: string) {
    return this.key + ":" + suffix;
  }
  async close() {
    await Promise.allSettled(this.pending.values());
    this.jobs.clear();
  }
  async getJob(id: string) {
    const job = this.jobs.get(id);
    if (job && job.expiry > Date.now()) return job;
    this.jobs.delete(id);
    return undefined;
  }
  private prune(job: Job) {
    const policy = job.state === "failed" ? job.opts.removeOnFail : job.opts.removeOnComplete;
    if (this.name === "ingest-signals" || job.opts.deduplication || policy === true) {
      this.jobs.delete(job.id);
      return;
    }
    const age = typeof policy === "object" ? (policy.age ?? 3600) : 3600;
    const limit =
      typeof policy === "object" ? (policy.count ?? 1000) : typeof policy === "number" ? policy : 1000;
    job.expiry = Date.now() + age * 1000;
    const completed = Array.from(this.jobs.values()).filter((j) => j.state === job.state);
    for (const earlier of completed.slice(0, Math.max(0, completed.length - limit)))
      this.jobs.delete(earlier.id);
  }
  async add(name: string, data: unknown, options: Options = {}) {
    const worker = workers.get(this.key);
    if (!worker) throw Error("No local worker for " + this.name);
    const opts = { ...this.options.defaultJobOptions, ...options };
    const id = opts.jobId ?? opts.deduplication?.id ?? randomUUID();
    const previous = this.jobs.get(id);
    if (previous && previous.expiry > Date.now()) {
      if (this.name === "ingest-signals") await this.pending.get(id);
      return previous;
    }
    const job: Job = {
      id,
      name,
      data,
      opts,
      state: "waiting",
      attemptsMade: 0,
      expiry: Infinity,
      getState: async () => job.state,
    };
    this.jobs.set(id, job);
    const done = worker.run(job).finally(() => {
      this.prune(job);
      this.pending.delete(id);
    });
    this.pending.set(id, done);
    if (this.name === "ingest-signals") await done;
    else void done.catch(() => {}); // failed jobs remain inspectable by their owners
    return job;
  }
  async addBulk(jobs: { name: string; data: unknown; opts: Options }[]) {
    return Promise.all(jobs.map(({ name, data, opts }) => this.add(name, data, opts)));
  }
}
