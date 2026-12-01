const { EventEmitter } = require("node:events");
const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const {
  iniciarConsumidorM6,
  EXCHANGE,
  ROUTING_KEY,
  QUEUE,
  DEAD_LETTER_QUEUE,
} = require("../../src/integraciones/m6Consumer");

function clienteAmqpFalso() {
  const canal = new EventEmitter();
  const conexion = new EventEmitter();
  const acciones = { ack: [], nack: [], published: [], bindings: [], queues: [], exchanges: [] };
  canal.assertExchange = async (...args) => acciones.exchanges.push(args);
  canal.assertQueue = async (...args) => acciones.queues.push(args);
  canal.bindQueue = async (...args) => acciones.bindings.push(args);
  canal.prefetch = async (count) => { acciones.prefetch = count; };
  canal.consume = async (_queue, callback, options) => { canal.callback = callback; acciones.consumeOptions = options; };
  canal.publish = (exchange, routingKey, content, options) => {
    acciones.published.push({ exchange, routingKey, content, options });
    return true;
  };
  canal.ack = (mensaje) => acciones.ack.push(mensaje);
  canal.nack = (...args) => acciones.nack.push(args);
  canal.close = async () => canal.emit("close");
  conexion.createChannel = async () => canal;
  conexion.close = async () => conexion.emit("close");
  return {
    acciones,
    canal,
    connect: async () => conexion,
  };
}

describe("consumidor RabbitMQ de cancelaciones M6", () => {
  test("declara exchange topic durable, colas y binding con los nombres literales del contrato v1.5.3", async () => {
    const amqpFalso = clienteAmqpFalso();
    const consumidor = iniciarConsumidorM6({
      url: "amqp://test",
      procesarEvento: async () => {},
      amqpClient: amqpFalso,
      env: {},
    });
    await consumidor.listo;

    assert.equal(EXCHANGE, "m6.events");
    assert.equal(ROUTING_KEY, "trip.cancelled");
    assert.equal(QUEUE, "m5.trips");
    assert.equal(DEAD_LETTER_QUEUE, "m5.trips.dlq");

    assert.deepEqual(amqpFalso.acciones.exchanges[0], ["m6.events", "topic", { durable: true }]);
    assert.ok(amqpFalso.acciones.queues.some(([nombre, opciones]) =>
      nombre === "m5.trips" && opciones.durable && opciones.arguments["x-dead-letter-routing-key"] === "m5.trips.dlq"
    ));
    assert.ok(amqpFalso.acciones.queues.some(([nombre, opciones]) =>
      nombre === "m5.trips.retry" && opciones.durable && opciones.arguments["x-dead-letter-routing-key"] === "m5.trips"
    ));
    assert.ok(amqpFalso.acciones.queues.some(([nombre, opciones]) =>
      nombre === "m5.trips.dlq" && opciones.durable
    ));
    assert.deepEqual(amqpFalso.acciones.bindings[0], ["m5.trips", "m6.events", "trip.cancelled"]);
    assert.equal(amqpFalso.acciones.prefetch, 1);
    await consumidor.detener();
  });

  test("permite sobrescribir exchange, routing key, cola y DLQ por variables de entorno", async () => {
    const amqpFalso = clienteAmqpFalso();
    const consumidor = iniciarConsumidorM6({
      url: "amqp://test",
      procesarEvento: async () => {},
      amqpClient: amqpFalso,
      env: {
        M6_RABBITMQ_EXCHANGE: "lab.events",
        M6_RABBITMQ_ROUTING_KEY: "lab.cancelled",
        M6_RABBITMQ_QUEUE: "lab.m5.trips",
        M6_RABBITMQ_DLQ: "lab.m5.trips.dlq",
      },
    });
    await consumidor.listo;

    assert.deepEqual(amqpFalso.acciones.exchanges[0], ["lab.events", "topic", { durable: true }]);
    assert.deepEqual(amqpFalso.acciones.bindings[0], ["lab.m5.trips", "lab.events", "lab.cancelled"]);
    assert.ok(amqpFalso.acciones.queues.some(([nombre]) => nombre === "lab.m5.trips.dlq"));
    await consumidor.detener();
  });

  test("confirma eventos procesados y envía JSON inválido a la DLQ", async () => {
    const amqpFalso = clienteAmqpFalso();
    const eventos = [];
    const consumidor = iniciarConsumidorM6({
      url: "amqp://test",
      procesarEvento: async (evento) => eventos.push(evento),
      amqpClient: amqpFalso,
      logger: { error() {}, info() {} },
    });
    await consumidor.listo;

    const valido = { content: Buffer.from('{"eventType":"TripCancelled"}') };
    await amqpFalso.canal.callback(valido);
    assert.deepEqual(eventos, [{ eventType: "TripCancelled" }]);
    assert.deepEqual(amqpFalso.acciones.ack, [valido]);

    const invalido = { content: Buffer.from("{") };
    await amqpFalso.canal.callback(invalido);
    assert.equal(amqpFalso.acciones.published.length, 1);
    assert.equal(amqpFalso.acciones.published[0].routingKey, "m5.trips.dlq");
    assert.equal(amqpFalso.acciones.published[0].options.headers["x-m5-dlq-motivo"], "json_invalido");
    assert.deepEqual(amqpFalso.acciones.ack, [valido, invalido]);
    assert.equal(consumidor.estadisticas().enviadosADlq, 1);
    await consumidor.detener();
  });

  test("reintenta fallos transitorios hasta maxReintentos y luego envía a la DLQ", async () => {
    const amqpFalso = clienteAmqpFalso();
    const consumidor = iniciarConsumidorM6({
      url: "amqp://test",
      procesarEvento: async () => { throw new Error("db caída"); },
      amqpClient: amqpFalso,
      maxReintentos: 2,
      retrasosMs: [100, 200],
      aleatorio: () => 0.5,
      logger: { error() {}, warn() {}, info() {} },
      env: {},
    });
    await consumidor.listo;

    const msg0 = { content: Buffer.from('{"eventId":"e1"}'), properties: { headers: {} } };
    await amqpFalso.canal.callback(msg0);
    assert.equal(amqpFalso.acciones.published[0].routingKey, "m5.trips.retry");
    assert.equal(amqpFalso.acciones.published[0].options.headers["x-m5-intento"], 1);

    const msg1 = { content: msg0.content, properties: { headers: { "x-m5-intento": 1 } } };
    await amqpFalso.canal.callback(msg1);
    assert.equal(amqpFalso.acciones.published[1].routingKey, "m5.trips.retry");
    assert.equal(amqpFalso.acciones.published[1].options.headers["x-m5-intento"], 2);

    const msg2 = { content: msg0.content, properties: { headers: { "x-m5-intento": 2 } } };
    await amqpFalso.canal.callback(msg2);
    assert.equal(amqpFalso.acciones.published[2].routingKey, "m5.trips.dlq");
    assert.equal(amqpFalso.acciones.published[2].options.headers["x-m5-dlq-motivo"], "reintentos_agotados");
    assert.equal(consumidor.estadisticas().reintentos, 2);
    assert.equal(consumidor.estadisticas().enviadosADlq, 1);
    await consumidor.detener();
  });
});
