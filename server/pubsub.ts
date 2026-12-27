import { EventEmitter } from 'node:events';

export interface PubSubBus {
  publish(channel: string, payload: string): Promise<void>;
  subscribe(channel: string, handler: (payload: string) => void): () => void;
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
