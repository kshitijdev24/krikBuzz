/**
 * Load test for Krikbuzz Live: connects 50 native WebSocket clients,
 * forces reconnects mid-stream with `since=<lastSeq>`, and reports
 * missed, duplicated, out-of-order balls and p50/p95/max delivery latency.
 *
 * Usage:
 *   npx tsx scripts/loadtest.ts [http://localhost:3000] [clients=50] [durationSec=20]
 */
import WebSocket from 'ws';

const targetArg = process.argv[2] || 'http://localhost:3000';
const clientCount = Number.parseInt(process.argv[3] || '50', 10);
const durationMs = Number.parseInt(process.argv[4] || '20', 10) * 1000;

const base = targetArg.replace(/\/+$/, '');
const wsBase = base.replace(/^http/, 'ws');

interface ClientStats {
  id: number;
  lastSeq: number;
  seen: Set<number>;
  duplicates: number;
  outOfOrder: number;
  latencies: number[];
  reconnects: number;
  ws: WebSocket | null;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx];
}

async function main() {
  const health = await fetch(`${base}/api/health`).then((r) => r.json());
  console.log('[loadtest] Health:', health);

  const matchRes = (await fetch(`${base}/api/matches/demo`).then((r) => r.json())) as {
    lastSeq?: number;
  };
  const startSeq: number = matchRes.lastSeq ?? 0;
  console.log(`[loadtest] Connecting ${clientCount} WS clients starting at seq=${startSeq} for ${durationMs / 1000}s...`);

  const stats: ClientStats[] = [];
  let running = true;
  let globalMaxSeq = startSeq;

  const connectClient = (c: ClientStats) => {
    if (!running) return;
    const url = `${wsBase}/ws?matchId=demo&since=${c.lastSeq}`;
    const ws = new WebSocket(url);
    c.ws = ws;

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString()) as { type: string; seq?: number; timestamp?: string };
        if (msg.type !== 'ball' || typeof msg.seq !== 'number') return;

        if (c.seen.has(msg.seq)) {
          c.duplicates += 1;
          return;
        }
        if (msg.seq <= c.lastSeq) {
          c.outOfOrder += 1;
        } else {
          c.lastSeq = msg.seq;
        }
        c.seen.add(msg.seq);
        if (msg.seq > globalMaxSeq) globalMaxSeq = msg.seq;

        if (msg.timestamp) {
          const latency = Date.now() - Date.parse(msg.timestamp);
          if (Number.isFinite(latency) && latency >= 0 && latency < 60_000) {
            c.latencies.push(latency);
          }
        }
      } catch {
        // ignore non-json
      }
    });

    ws.on('close', () => {
      if (!running) return;
      c.reconnects += 1;
      setTimeout(() => connectClient(c), 120 + Math.floor(Math.random() * 180));
    });
    ws.on('error', () => {
      ws.close();
    });
  };

  for (let i = 0; i < clientCount; i++) {
    const c: ClientStats = {
      id: i,
      lastSeq: startSeq,
      seen: new Set(),
      duplicates: 0,
      outOfOrder: 0,
      latencies: [],
      reconnects: 0,
      ws: null,
    };
    stats.push(c);
    connectClient(c);
  }

  // Force 2 waves of mid-stream reconnects on 25% of clients
  const wave1 = setTimeout(() => {
    console.log('[loadtest] Forcing reconnect wave 1...');
    stats.slice(0, Math.floor(clientCount / 4)).forEach((c) => c.ws?.close());
  }, Math.floor(durationMs * 0.35));

  const wave2 = setTimeout(() => {
    console.log('[loadtest] Forcing reconnect wave 2...');
    stats.slice(Math.floor(clientCount / 4), Math.floor(clientCount / 2)).forEach((c) => c.ws?.close());
  }, Math.floor(durationMs * 0.65));

  await new Promise((r) => setTimeout(r, durationMs));
  clearTimeout(wave1);
  clearTimeout(wave2);

  // Give reconnecting sockets 1.5s to finish replay
  await new Promise((r) => setTimeout(r, 1500));
  running = false;
  stats.forEach((c) => c.ws?.close());

  const expectedCount = Math.max(0, globalMaxSeq - startSeq);
  let totalMissed = 0;
  let totalDuplicates = 0;
  let totalOutOfOrder = 0;
  const allLatencies: number[] = [];

  for (const c of stats) {
    let missed = 0;
    for (let s = startSeq + 1; s <= globalMaxSeq; s++) {
      if (!c.seen.has(s)) missed += 1;
    }
    totalMissed += missed;
    totalDuplicates += c.duplicates;
    totalOutOfOrder += c.outOfOrder;
    allLatencies.push(...c.latencies);
  }

  allLatencies.sort((a, b) => a - b);
  const p50 = percentile(allLatencies, 0.5);
  const p95 = percentile(allLatencies, 0.95);
  const max = allLatencies[allLatencies.length - 1] ?? 0;

  console.log('\n--- Krikbuzz Live Load Test Report ---');
  console.log(`Target:        ${base}`);
  console.log(`Clients:       ${clientCount}`);
  console.log(`Seq range:     ${startSeq + 1}..${globalMaxSeq} (${expectedCount} deliveries)`);
  console.log(`Missed:        ${totalMissed}`);
  console.log(`Duplicates:    ${totalDuplicates}`);
  console.log(`Out-of-order:  ${totalOutOfOrder}`);
  console.log(`Latency (ms):  p50=${p50}  p95=${p95}  max=${max}`);
  console.log(`Result:        ${totalMissed === 0 && totalOutOfOrder === 0 && max < 1000 ? 'PASS' : 'CHECK'}`);
}

main().catch((err) => {
  console.error('[loadtest] failed:', err);
  process.exit(1);
});
