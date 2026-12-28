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
import {
  BatchSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
  type TimedEvent,
} from '@opentelemetry/sdk-trace';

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

/**
 * Error text without the data in it. Database and Prisma errors quote what was sent: Postgres puts
 * the values in the message ("invalid input syntax for type uuid: "…"") and Prisma's validation
 * errors print the whole call on the lines after the first, tip text included. Keep the first line
 * only, mask anything quoted, email addresses and phone-like numbers, and keep it short.
 */
export function safeMessage(message: unknown): string | undefined {
  if (typeof message !== 'string') return undefined;
  const firstLine =
    message
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? '';
  return maskContacts(firstLine.replace(/"[^"]*"|'[^']*'/g, '"…"')).slice(0, 200);
}

/** Email addresses and phone-like numbers (7 or more digits, with spaces or dashes) masked. */
function maskContacts(text: string): string {
  return text
    .replace(/[^\s@"'<>()]+@[^\s@"'<>()]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{5,}\d/g, '[number]');
}

/** Every text in a log field, at any depth, with contacts masked. */
function maskValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return maskContacts(value);
  if (depth > 4 || !value || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => maskValue(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, maskValue(item, depth + 1)]),
  );
}

/**
 * A logged error, reduced to what it was. Pino copies every field of an error into the log, and
 * some carry data: Postgres' `detail` ("Key (email)=(…) already exists"), Prisma's `meta`, the stack
 * (with the full message again).
 */
function cleanError(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const error = value as Record<string, unknown>;
  const clean: Record<string, string> = {};
  const type = error.type ?? error.name;
  if (typeof type === 'string') clean.type = type;
  if (typeof error.code === 'string' || typeof error.code === 'number')
    clean.code = String(error.code);
  const message = safeMessage(error.message);
  if (message) clean.message = message;
  return clean;
}

/** An exception recorded on a span: its type, and its message without the data; no stack. */
function cleanEvent(event: TimedEvent): TimedEvent {
  if (event.name !== 'exception' || !event.attributes) {
    return {
      ...event,
      attributes: event.attributes ? cleanAttributes(event.attributes) : undefined,
    };
  }
  const attributes = cleanAttributes(event.attributes);
  delete attributes['exception.stacktrace'];
  const message = safeMessage(attributes['exception.message']);
  if (message) attributes['exception.message'] = message;
  else delete attributes['exception.message'];
  return { ...event, attributes };
}

/** Passes every span on with the attributes above removed and error text cleaned. */
class PrivacySpanExporter implements SpanExporter {
  constructor(private readonly inner: SpanExporter) {}

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    const cleaned = spans.map(
      (span) =>
        // Keep the span's own methods (spanContext()) and fields; override only what can carry data.
        Object.assign(Object.create(span) as ReadableSpan, {
          attributes: cleanAttributes(span.attributes),
          events: span.events.map(cleanEvent),
          status: { code: span.status.code, message: safeMessage(span.status.message) },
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
 * Logged errors keep their type, code and a cleaned message; the log line itself is cleaned the
 * same way, as Nest logs an unhandled error's message (a Prisma one can hold a whole tip) as the line.
 */
class PrivacyLogProcessor implements LogRecordProcessor {
  constructor(private readonly inner: LogRecordProcessor) {}

  onEmit(record: ReadWriteLogRecord, context?: Context): void {
    if (typeof record.body === 'string') record.setBody(safeMessage(record.body) ?? '');
    for (const key of ['err', 'error']) {
      if (record.attributes[key] !== undefined) {
        record.setAttribute(key, cleanError(record.attributes[key]) ?? '[error]');
      }
    }
    if (record.attributes.stack !== undefined) record.setAttribute('stack', '[removed]');
    const req = record.attributes.req as Record<string, unknown> | undefined;
    if (req && typeof req === 'object') {
      const url = typeof req.url === 'string' ? req.url.split('?')[0] : undefined;
      record.setAttribute('req', { id: req.id as string, method: req.method as string, url });
    }
    const res = record.attributes.res as Record<string, unknown> | undefined;
    if (res && typeof res === 'object') {
      record.setAttribute('res', { statusCode: res.statusCode as number });
    }
    // The pino integration turns a logged error into exception.* fields: same rules as on spans.
    if (record.attributes['exception.stacktrace'] !== undefined) {
      record.setAttribute('exception.stacktrace', '[removed]');
    }
    if (record.attributes['exception.message'] !== undefined) {
      record.setAttribute(
        'exception.message',
        safeMessage(record.attributes['exception.message']) ?? '',
      );
    }
    // Any other field a log line adds (`to`, `reason`, …): emails and phone numbers masked.
    for (const [key, value] of Object.entries(record.attributes)) {
      if (key === 'req' || key === 'res') continue;
      const masked = maskValue(value);
      if (masked !== value) record.setAttribute(key, masked as AttributeValue);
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

let sdk: NodeSDK | undefined;

/**
 * Sends what is still waiting and stops. Called from the app's own shutdown (Nest runs it on
 * SIGTERM, before the process exits), so the last spans, metrics and logs of a deploy are not lost.
 * Waits at most 5 seconds, so an unreachable collector cannot hold up a restart.
 */
export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) return;
  const running = sdk;
  sdk = undefined;
  await Promise.race([
    running.shutdown().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 5_000).unref()),
  ]);
}

if (process.env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim()) {
  // The app is ES modules: this hook lets the instrumentations patch modules loaded with `import`
  // (NestJS, Express, pino), not only those loaded with require().
  register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);

  sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME?.trim() || 'ethicspoint-backend',
    resource: resourceFromAttributes({
      'deployment.environment.name': process.env.APP_ENV ?? 'dev',
    }),
    // The exporters read OTEL_EXPORTER_OTLP_ENDPOINT (and _HEADERS) themselves.
    spanProcessors: [
      new BatchSpanProcessor({ exporter: new PrivacySpanExporter(new OTLPTraceExporter()) }),
    ],
    metricReaders: [
      new PeriodicExportingMetricReader({
        exporter: new OTLPMetricExporter(),
        exportIntervalMillis: 60_000,
      }),
    ],
    logRecordProcessors: [
      new PrivacyLogProcessor(new BatchLogRecordProcessor({ exporter: new OTLPLogExporter() })),
    ],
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
