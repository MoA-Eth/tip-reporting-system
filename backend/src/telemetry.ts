/**
 * OpenTelemetry: request traces, metrics and logs sent to an OTLP collector such as SigNoz.
 *
 * Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set. Loaded before the app with
 * `node --import ./dist/telemetry.js dist/main.js`, so the libraries it times (http, express,
 * NestJS, pg, pino) are patched before anything imports them.
 *
 * Tips are anonymous, so nothing that could identify a reporter or reveal a tip leaves the server:
 * no tip text, no request bodies, no query strings, no IP addresses or user agents, and SQL is
 * sent as the parameterised statement only (never the values).
 */
import { register } from 'node:module';
import type { Attributes, AttributeValue, Context } from '@opentelemetry/api';
import type { ExportResult } from '@opentelemetry/core';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { PinoInstrumentation } from '@opentelemetry/instrumentation-pino';
import { RuntimeNodeInstrumentation } from '@opentelemetry/instrumentation-runtime-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchLogRecordProcessor,
  type LogRecordProcessor,
  type ReadWriteLogRecord,
} from '@opentelemetry/sdk-logs';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { BatchSpanProcessor, type ReadableSpan, type SpanExporter } from '@opentelemetry/sdk-trace';

/** Span attributes that can carry a reporter's identity or a secret: never exported. */
const DROPPED = new Set([
  'url.full',
  'url.query',
  'http.url',
  'http.target',
  'client.address',
  'client.port',
  'network.peer.address',
  'network.peer.port',
  'http.client_ip',
  'net.peer.ip',
  'net.sock.peer.addr',
  'user_agent.original',
  'http.user_agent',
  'http.request.header.x-forwarded-for',
  'http.request.header.cookie',
  'http.request.header.authorization',
  'db.query.parameter',
]);

function cleanAttributes(attributes: Attributes): Attributes {
  const clean: Attributes = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (DROPPED.has(key) || key.startsWith('db.query.parameter.')) continue;
    // A path can hold ids; the route template (/api/staff/complaints/:id) says the same safely.
    if (key === 'url.path' && attributes['http.route']) continue;
    clean[key] = value as AttributeValue;
  }
  return clean;
}

/** Passes every span on with the attributes above removed. */
class PrivacySpanExporter implements SpanExporter {
  constructor(private readonly inner: SpanExporter) {}

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    const cleaned = spans.map(
      (span) =>
        // Keep the span's own methods (spanContext()) and fields; override only the attributes.
        Object.assign(Object.create(span) as ReadableSpan, {
          attributes: cleanAttributes(span.attributes),
          events: span.events.map((event) => ({
            ...event,
            attributes: event.attributes ? cleanAttributes(event.attributes) : undefined,
          })),
        }) as ReadableSpan,
    );
    this.inner.export(cleaned, done);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush?.() ?? Promise.resolve();
  }
}

/**
 * pino-http's request log carries headers, the client address and the full URL (with the SMS
 * gateway's token and the sender's number in it): keep only what the request was and how it went.
 */
class PrivacyLogProcessor implements LogRecordProcessor {
  constructor(private readonly inner: LogRecordProcessor) {}

  onEmit(record: ReadWriteLogRecord, context?: Context): void {
    const req = record.attributes.req as Record<string, unknown> | undefined;
    if (req && typeof req === 'object') {
      const url = typeof req.url === 'string' ? req.url.split('?')[0] : undefined;
      record.setAttribute('req', { id: req.id as string, method: req.method as string, url });
    }
    const res = record.attributes.res as Record<string, unknown> | undefined;
    if (res && typeof res === 'object') {
      record.setAttribute('res', { statusCode: res.statusCode as number });
    }
    this.inner.onEmit(record, context);
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush();
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }
}

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) {
  // The app is ES modules: this hook lets the instrumentations patch modules loaded with `import`
  // (NestJS, Express, pino), not only those loaded with require().
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME?.trim() || 'ethicspoint-backend',
    resource: resourceFromAttributes({
      'deployment.environment.name': process.env.APP_ENV ?? 'dev',
    }),
    // The exporters read OTEL_EXPORTER_OTLP_ENDPOINT (and _HEADERS) themselves.
    spanProcessors: [new BatchSpanProcessor({ exporter: new PrivacySpanExporter(new OTLPTraceExporter()) })],
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: 60_000,
      }),
    ],
    logRecordProcessors: [new PrivacyLogProcessor(new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() }))],
    instrumentations: [
      new HttpInstrumentation({
        // Health checks every few seconds would drown the real traffic.
        ignoreIncomingRequestHook: (req) => req.url?.startsWith('/api/health') ?? false,
      }),
      new ExpressInstrumentation(),
      new NestInstrumentation(),
      // Parameterised SQL only: the values (tip text, names, phone numbers) are never attached.
      new PgInstrumentation({ enhancedDatabaseReporting: false }),
      new PinoInstrumentation(),
      new RuntimeNodeInstrumentation(),
    ],
  });
  sdk.start();
}
