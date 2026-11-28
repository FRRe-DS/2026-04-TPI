// OpenTelemetry para M5 (G04) - equipo DevOps. Ver devops/contrato-devops-m5.md.
//
// Se carga ANTES que la app, sin tocar src/:
//   node --require ./devops/otel/telemetria.cjs src/main.js
//
// Configura el SDK y autoinstrumenta HTTP/Express (requests entrantes), undici (fetch hacia los
// otros módulos), Prisma (consultas a MySQL), pino (logs con trace_id) y amqplib, y agrega CPU y
// memoria del proceso (host-metrics), con los mismos nombres que G13.
//
// Todo se configura con variables de entorno OTEL_* (valores por defecto en el Dockerfile):
// destino (OTEL_EXPORTER_OTLP_ENDPOINT, OTEL_EXPORTER_OTLP_HEADERS), nombre del servicio,
// exportadores, intervalo de métricas. OTEL_SDK_DISABLED=true la apaga.
"use strict";

if (process.env.OTEL_SDK_DISABLED === "true") return;

const { metrics } = require("@opentelemetry/api");
const { NodeSDK } = require("@opentelemetry/sdk-node");
const { getNodeAutoInstrumentations } = require("@opentelemetry/auto-instrumentations-node");
const { HostMetrics } = require("@opentelemetry/host-metrics");
const { PrismaInstrumentation } = require("@prisma/instrumentation");

const sdk = new NodeSDK({
  instrumentations: [
    getNodeAutoInstrumentations({
      // Generan muchos spans de bajo valor para M5.
      "@opentelemetry/instrumentation-fs": { enabled: false },
      "@opentelemetry/instrumentation-dns": { enabled: false },
      "@opentelemetry/instrumentation-net": { enabled: false },
      // Express: solo los manejadores de las rutas, no un span por cada middleware. El paquete
      // router de Express 5 duplicaría esos mismos spans.
      "@opentelemetry/instrumentation-express": { ignoreLayersType: ["middleware"] },
      "@opentelemetry/instrumentation-router": { enabled: false },
    }),
    // Prisma: la operación, las transacciones y las consultas SQL; no los pasos internos del cliente.
    new PrismaInstrumentation({
      ignoreSpanTypes: ["prisma:client:serialize", "prisma:client:compile", /^prisma:engine/],
    }),
  ],
});
sdk.start();

// CPU y memoria del proceso: process.cpu.utilization y process.memory.usage (como en G13).
new HostMetrics({ meterProvider: metrics.getMeterProvider(), name: "m5-host-metrics" }).start();

// Al cerrar, se envía lo que quedó pendiente.
process.once("beforeExit", () => {
  sdk.shutdown().catch(() => {});
});
