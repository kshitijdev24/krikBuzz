import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { WsServerMessage } from '../shared/schemas.ts';
import { matchChannel, type PubSubBus } from './pubsub.ts';
import type { KrikbuzzStore } from './storage.ts';

const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MiB backpressure disconnect threshold
const HEARTBEAT_INTERVAL_MS = 25000;

interface TrackedClient {
  ws: WebSocket;
  matchId: string;
  isAlive: boolean;
  buffering: boolean;
  buffer: string[];
  unsubscribe: () => void;
}

export class MatchWsHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Set<TrackedClient>();
  private readonly heartbeatTimer: ReturnType<typeof setInterval>;

  constructor(
    httpServer: HttpServer,
    private readonly store: KrikbuzzStore,
    private readonly pubsub: PubSubBus,
  ) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/ws' });
    this.wss.on('connection', (ws, req) => this.handleConnection(ws, req.url ?? '/ws'));

    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients) {
        if (!client.isAlive) {
          this.cleanupClient(client);
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  public getClientCount(): number {
    return this.clients.size;
  }

  /**
   * Serializes a message ONCE and publishes over the pub/sub bus so all
   * subscribers receive the identical pre-serialized frame.
   */
  public async broadcast(matchId: string, msg: WsServerMessage): Promise<void> {
    const serialized = JSON.stringify(msg);
    await this.pubsub.publish(matchChannel(matchId), serialized);
  }

  private safeSend(client: TrackedClient, serialized: string) {
    if (client.ws.readyState !== WebSocket.OPEN) return;
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      // Disconnect slow clients; they can reconnect with since=<lastSeq> and replay
      this.cleanupClient(client);
      client.ws.close(1008, 'Slow consumer — reconnect to catch up');
      return;
    }
    client.ws.send(serialized);
  }

  private cleanupClient(client: TrackedClient) {
    if (this.clients.has(client)) {
      this.clients.delete(client);
      client.unsubscribe();
    }
  }

  private handleConnection(ws: WebSocket, rawUrl: string) {
    let url: URL;
    try {
      url = new URL(rawUrl, 'http://localhost');
    } catch {
      ws.close(1008, 'Invalid URL');
      return;
    }

    const matchId = url.searchParams.get('matchId')?.trim() || '';
    if (!matchId || !this.store.hasMatch(matchId)) {
      ws.close(1008, `Unknown match '${matchId}'`);
      return;
    }

    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam.trim() !== '';
    const sinceSeq = hasSince ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : null;

    const client: TrackedClient = {
      ws,
      matchId,
      isAlive: true,
      buffering: hasSince,
      buffer: [],
      unsubscribe: () => {},
    };

    // STEP 1: Subscribe to live pub/sub events FIRST and buffer them if replaying
    client.unsubscribe = this.pubsub.subscribe(matchChannel(matchId), (serialized) => {
      if (client.buffering) {
        client.buffer.push(serialized);
      } else {
        this.safeSend(client, serialized);
      }
    });

    this.clients.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed = JSON.parse(text) as { type?: string; ts?: number };
        if (parsed.type === 'ping') {
          this.safeSend(client, JSON.stringify({ type: 'pong', ts: Date.now() }));
        }
      } catch {
        // Ignore non-JSON control frames
      }
    });

    ws.on('close', () => this.cleanupClient(client));
    ws.on('error', () => this.cleanupClient(client));

    if (hasSince && sinceSeq !== null) {
      // STEP 2: Read missed balls with seq > sinceSeq from database in ascending order
      const missedBalls = this.store.getBallsSince(matchId, sinceSeq);
      let lastSentSeq = sinceSeq;

      // STEP 3: Send them in order
      for (const ball of missedBalls) {
        const frame = JSON.stringify({ type: 'ball', ...ball } satisfies WsServerMessage);
        this.safeSend(client, frame);
        if (ball.seq > lastSentSeq) lastSentSeq = ball.seq;
      }

      // STEP 4: Flush the buffer, dropping any ball with seq <= lastSentSeq
      const buffered = client.buffer.splice(0, client.buffer.length);
      client.buffering = false;
      for (const frame of buffered) {
        try {
          const parsed = JSON.parse(frame) as { type?: string; seq?: number };
          if (parsed.type === 'ball' && typeof parsed.seq === 'number' && parsed.seq <= lastSentSeq) {
            continue;
          }
          if (parsed.type === 'ball' && typeof parsed.seq === 'number' && parsed.seq > lastSentSeq) {
            lastSentSeq = parsed.seq;
          }
        } catch {
          // forward non-ball frame
        }
        this.safeSend(client, frame);
      }

      // Notify client of catch-up count (non-ball message type)
      if (missedBalls.length > 0) {
        this.safeSend(
          client,
          JSON.stringify({
            type: 'caught_up',
            matchId,
            replayed: missedBalls.length,
            lastSeq: lastSentSeq,
          } satisfies WsServerMessage),
        );
      }
    }
    // STEP 5: Now in live mode (buffering === false)
  }

  public close() {
    clearInterval(this.heartbeatTimer);
    for (const client of this.clients) {
      client.unsubscribe();
      client.ws.terminate();
    }
    this.clients.clear();
    this.wss.close();
  }
}
