import { EventEmitter } from 'node:events';
import { createClient, type RedisClientType } from 'redis';

export interface PubSubBus {
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: (payload: string) => void): () => void;
  close(): Promise<void>;
}

/**
 * In-process pub/sub bus implementing the same channel contract as Redis pub/sub.
 * In multi-instance deployments (docker-compose / Kubernetes), swap with a Redis adapter
 * publishing serialized frames over `krikbuzz:match:<id>`.
 */
export class InMemoryPubSub implements PubSubBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(500);
  }

  async publish(channel: string, payload: string): Promise<void> {
    this.emitter.emit(channel, payload);
  }

  subscribe(channel: string, handler: (payload: string) => void): () => void {
    this.emitter.on(channel, handler);
    return () => {
      this.emitter.off(channel, handler);
    };
  }

  async close(): Promise<void> {}
}

export class RedisPubSub implements PubSubBus {
  private readonly publisher: RedisClientType;
  private readonly subscriber: RedisClientType;

  constructor(url: string) {
    this.publisher = createClient({ url });
    this.subscriber = createClient({ url });
  }

  async connect(): Promise<void> {
    await Promise.all([this.publisher.connect(), this.subscriber.connect()]);
  }

  async publish(channel: string, payload: string): Promise<void> {
    await this.publisher.publish(channel, payload);
  }

  subscribe(channel: string, handler: (payload: string) => void): () => void {
    const subscription = this.subscriber.subscribe(channel, handler);
    return () => {
      void subscription.then(() => this.subscriber.unsubscribe(channel, handler));
    };
  }

  async close(): Promise<void> {
    await Promise.all([this.publisher.close(), this.subscriber.close()]);
  }
}

export class RedisSimulatorLease {
  private readonly client: RedisClientType;

  constructor(url: string) {
    this.client = createClient({ url });
  }

  async connect(): Promise<void> {
    await this.client.connect();
  }

  async acquire(instanceId: string, ttlMs: number): Promise<boolean> {
    const result = await this.client.set('krikbuzz:simulator:lease', instanceId, {
      NX: true,
      PX: ttlMs,
    });
    return result === 'OK';
  }

  async renew(instanceId: string, ttlMs: number): Promise<boolean> {
    const current = await this.client.get('krikbuzz:simulator:lease');
    if (current !== instanceId) return false;
    await this.client.pExpire('krikbuzz:simulator:lease', ttlMs);
    return true;
  }

  async release(instanceId: string): Promise<void> {
    await this.client.eval(
      `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end return 0`,
      { keys: ['krikbuzz:simulator:lease'], arguments: [instanceId] },
    );
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

/**
 * Sliding-window rate limiter matching Redis ZSET semantics:
 * keeps timestamps per key within [now - windowMs, now].
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  check(key: string, maxRequests: number, windowMs: number, now = Date.now()): RateLimitResult {
    const cutoff = now - windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(0, oldest + windowMs - now);
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterMs };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return { allowed: true, remaining: maxRequests - timestamps.length, retryAfterMs: 0 };
  }

  reset(key?: string) {
    if (key) this.buckets.delete(key);
    else this.buckets.clear();
  }
}

export function matchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}`;
}
