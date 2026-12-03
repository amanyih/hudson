/**
 * A stand-in for a telemetry collector (OTLP over HTTP, JSON encoding) that
 * also serves the site's signing keys. Keeps everything it receives.
 */
import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';

type KeyValue = { key: string; value: Record<string, unknown> };

export type ExportedSpan = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  attributes: Record<string, unknown>;
  resource: Record<string, unknown>;
};

export type ExportedLog = {
  traceId?: string;
  severityText: string;
  body: unknown;
  attributes: Record<string, unknown>;
};

export type ExportedMetric = {
  name: string;
  points: { attributes: Record<string, unknown> }[];
};

const valueOf = (v: Record<string, any>): unknown =>
  v.stringValue ??
  v.boolValue ??
  (v.intValue !== undefined ? Number(v.intValue) : undefined) ??
  v.doubleValue ??
  (v.kvlistValue ? attrs(v.kvlistValue.values) : undefined);

const attrs = (list: KeyValue[] = []) =>
  Object.fromEntries(list.map(kv => [kv.key, valueOf(kv.value)]));

export async function startOtlpReceiver(jwks: object) {
  const spans: ExportedSpan[] = [];
  const logs: ExportedLog[] = [];
  const metrics: ExportedMetric[] = [];

  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      if (req.url === '/jwks') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(jwks));
      }
      const data = body ? JSON.parse(body) : {};
      if (req.url === '/v1/traces') {
        for (const rs of data.resourceSpans ?? []) {
          const resource = attrs(rs.resource?.attributes);
          for (const ss of rs.scopeSpans ?? []) {
            for (const s of ss.spans ?? []) {
              spans.push({
                traceId: s.traceId,
                spanId: s.spanId,
                parentSpanId: s.parentSpanId || undefined,
                name: s.name,
                kind: s.kind,
                attributes: attrs(s.attributes),
                resource,
              });
            }
          }
        }
      } else if (req.url === '/v1/logs') {
        for (const rl of data.resourceLogs ?? []) {
          for (const sl of rl.scopeLogs ?? []) {
            for (const r of sl.logRecords ?? []) {
              logs.push({
                traceId: r.traceId || undefined,
                severityText: r.severityText,
                body: r.body?.stringValue,
                attributes: attrs(r.attributes),
              });
            }
          }
        }
      } else if (req.url === '/v1/metrics') {
        for (const rm of data.resourceMetrics ?? []) {
          for (const sm of rm.scopeMetrics ?? []) {
            for (const m of sm.metrics ?? []) {
              const data = m.sum ?? m.gauge ?? m.histogram ?? {};
              metrics.push({
                name: m.name,
                points: (data.dataPoints ?? []).map((p: any) => ({
                  attributes: attrs(p.attributes),
                })),
              });
            }
          }
        }
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    spans,
    logs,
    metrics,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
