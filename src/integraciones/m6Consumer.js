const amqp = require("amqplib");

// Nombres confirmados por M6 en docs/openapi-m5-actualizado-v1.5.3.yml
// (x-integraciones.M6.evento_cancelacion). Se pueden pisar por entorno para no
// quedar atados a un broker de laboratorio.
const NOMBRES_CONTRATO = Object.freeze({
  exchange: "m6.events",
  routingKey: "trip.cancelled",
  queue: "m5.trips",
  dlq: "m5.trips.dlq",
});

// Reintentos acotados: 5 s, 30 s y 2 min (con jitter). Al cuarto fallo el mensaje
// va a la DLQ; no se vuelve a encolar indefinidamente.
const MAX_REINTENTOS = 3;
const RETRASOS_MS = Object.freeze([5_000, 30_000, 120_000]);

function leerNombres(options = {}, env = process.env) {
  return {
    exchange: options.exchange ?? env.M6_RABBITMQ_EXCHANGE ?? NOMBRES_CONTRATO.exchange,
    routingKey: options.routingKey ?? env.M6_RABBITMQ_ROUTING_KEY ?? NOMBRES_CONTRATO.routingKey,
    queue: options.queue ?? env.M6_RABBITMQ_QUEUE ?? NOMBRES_CONTRATO.queue,
    dlq: options.dlq ?? env.M6_RABBITMQ_DLQ ?? NOMBRES_CONTRATO.dlq,
  };
}

// El jitter evita que todos los mensajes caídos reintenten en el mismo instante.
function conJitter(ms, aleatorio = Math.random) {
  const margen = Math.floor(ms * 0.2);
  return ms - margen + Math.floor(aleatorio() * (margen * 2 + 1));
}

function iniciarConsumidorM6({
  url,
  procesarEvento,
  logger,
  amqpClient = amqp,
  reintentoMs = 1_000,
  reintentoMaxMs = 30_000,
  nombres = {},
  maxReintentos = MAX_REINTENTOS,
  retrasosMs = RETRASOS_MS,
  aleatorio = Math.random,
  env = process.env,
} = {}) {
  if (!url || typeof procesarEvento !== "function") {
    throw new Error("M6_RABBITMQ_URL y procesarEvento son obligatorios");
  }

  const { exchange, routingKey, queue, dlq } = leerNombres(nombres, env);
  const colaReintentos = `${queue}.retry`;

  let connection = null;
  let channel = null;
  let temporizador = null;
  let detenido = false;
  let conectando = false;
  let intentosConexion = 0;

  const estadisticas = {
    reintentos: 0,
    enviadosADlq: 0,
    conexiones: 0,
    ultimoError: null,
  };

  function programarReconexion() {
    if (detenido || temporizador) return;
    intentosConexion += 1;
    const base = Math.min(reintentoMs * (2 ** (intentosConexion - 1)), reintentoMaxMs);
    const espera = conJitter(base, aleatorio);
    temporizador = setTimeout(() => {
      temporizador = null;
      void conectar();
    }, espera);
    temporizador.unref?.();
  }

  async function cerrarConexion() {
    const canalActual = channel;
    const conexionActual = connection;
    channel = null;
    connection = null;
    try { await canalActual?.close(); } catch (error) {
      logger?.warn({ err: error }, "no se pudo cerrar el canal de RabbitMQ");
    }
    try { await conexionActual?.close(); } catch (error) {
      logger?.warn({ err: error }, "no se pudo cerrar la conexión de RabbitMQ");
    }
  }

  // Un mensaje que no debe reintentarse se republica explícitamente en la DLQ.
  // Así funciona aunque la cola haya sido declarada antes sin dead-lettering.
  function enviarADlq(canal, mensaje, motivo) {
    const props = mensaje.properties ?? {};
    canal.publish("", dlq, mensaje.content, {
      persistent: true,
      contentType: props.contentType,
      headers: { ...(props.headers ?? {}), "x-m5-dlq-motivo": String(motivo).slice(0, 200) },
    });
    canal.ack(mensaje);
    estadisticas.enviadosADlq += 1;
    logger?.error({ motivo, cola: dlq }, "mensaje M6 enviado a la DLQ");
  }

  function programarReintento(canal, mensaje, error, intento) {
    const indice = Math.min(intento, retrasosMs.length - 1);
    const retraso = conJitter(retrasosMs[indice], aleatorio);
    const siguienteIntento = intento + 1;
    const props = mensaje.properties ?? {};
    canal.publish("", colaReintentos, mensaje.content, {
      persistent: true,
      contentType: props.contentType,
      expiration: String(retraso),
      headers: {
        ...(props.headers ?? {}),
        "x-m5-intento": siguienteIntento,
        "x-m5-retraso-ms": retraso,
      },
    });
    canal.ack(mensaje);
    estadisticas.reintentos += 1;
    logger?.warn(
      { err: error, intento: siguienteIntento, reintentoEnMs: retraso, cola: colaReintentos },
      "falló el procesamiento de un evento M6; se programó un reintento acotado"
    );
  }

  async function procesarMensaje(canal, mensaje) {
    if (!mensaje) return;
    const headers = mensaje.properties?.headers ?? {};
    const intento = Number.isInteger(headers["x-m5-intento"]) ? headers["x-m5-intento"] : 0;

    let evento;
    try {
      evento = JSON.parse(mensaje.content.toString("utf8"));
    } catch (error) {
      logger?.error({ err: error }, "mensaje JSON inválido recibido desde M6; se envía a la DLQ");
      enviarADlq(canal, mensaje, "json_invalido");
      return;
    }

    try {
      await procesarEvento(evento);
      canal.ack(mensaje);
    } catch (error) {
      estadisticas.ultimoError = String(error?.message || error);
      if (error?.noReintentar) {
        logger?.error({ err: error, eventId: evento?.eventId }, "evento M6 inválido; se envía a la DLQ");
        enviarADlq(canal, mensaje, "no_reintentable");
        return;
      }
      if (intento >= maxReintentos) {
        logger?.error(
          { err: error, eventId: evento?.eventId, intentos: intento },
          "se agotaron los reintentos del evento M6; se envía a la DLQ"
        );
        enviarADlq(canal, mensaje, "reintentos_agotados");
        return;
      }
      try {
        programarReintento(canal, mensaje, error, intento);
      } catch (publicarError) {
        // Si el broker no acepta la publicación, dejamos el mensaje sin ack para
        // que RabbitMQ lo reentregue al reconectar.
        logger?.error({ err: publicarError }, "no se pudo programar el reintento del evento M6");
        await cerrarConexion();
        programarReconexion();
      }
    }
  }

  async function conectar() {
    if (detenido || conectando || connection) return;
    conectando = true;
    try {
      const nuevaConexion = await amqpClient.connect(url);
      if (detenido) {
        try { await nuevaConexion.close(); } catch (error) {
          logger?.warn({ err: error }, "no se pudo cerrar una conexión RabbitMQ iniciada durante el apagado");
        }
        return;
      }
      connection = nuevaConexion;
      intentosConexion = 0;
      estadisticas.conexiones += 1;
      nuevaConexion.on("error", (error) => logger?.error({ err: error }, "error de conexión RabbitMQ de M5"));
      nuevaConexion.on("close", () => {
        if (connection === nuevaConexion) {
          connection = null;
          channel = null;
          programarReconexion();
        }
      });

      const nuevoCanal = await nuevaConexion.createChannel();
      channel = nuevoCanal;
      await nuevoCanal.assertExchange(exchange, "topic", { durable: true });
      await nuevoCanal.assertQueue(dlq, { durable: true });
      await nuevoCanal.assertQueue(colaReintentos, {
        durable: true,
        arguments: {
          "x-dead-letter-exchange": "",
          "x-dead-letter-routing-key": queue,
        },
      });
      await nuevoCanal.assertQueue(queue, {
        durable: true,
        arguments: {
          "x-dead-letter-exchange": "",
          "x-dead-letter-routing-key": dlq,
        },
      });
      await nuevoCanal.bindQueue(queue, exchange, routingKey);
      await nuevoCanal.prefetch(1);
      connection = nuevaConexion;
      channel = nuevoCanal;
      nuevoCanal.on("close", () => {
        if (channel === nuevoCanal) {
          channel = null;
          connection = null;
          void nuevaConexion.close().catch((error) => logger?.warn({ err: error }, "no se pudo cerrar la conexión de RabbitMQ"));
          programarReconexion();
        }
      });
      await nuevoCanal.consume(queue, (mensaje) => procesarMensaje(nuevoCanal, mensaje), { noAck: false });
      logger?.info(
        { exchange, routingKey, queue, dlq, colaReintentos },
        "consumidor de cancelaciones M6 conectado"
      );
    } catch (error) {
      logger?.error({ err: error }, "no se pudo conectar el consumidor de cancelaciones M6; se reintentará con backoff");
      estadisticas.ultimoError = String(error?.message || error);
      await cerrarConexion();
      programarReconexion();
    } finally {
      conectando = false;
    }
  }

  const listo = conectar();
  return {
    listo,
    nombres: { exchange, routingKey, queue, dlq, colaReintentos },
    maxReintentos,
    estaConectado: () => Boolean(connection && channel),
    estadisticas: () => ({ ...estadisticas, conectado: Boolean(connection && channel) }),
    detener: async () => {
      detenido = true;
      if (temporizador) clearTimeout(temporizador);
      temporizador = null;
      await cerrarConexion();
    },
  };
}

module.exports = {
  iniciarConsumidorM6,
  leerNombres,
  NOMBRES_CONTRATO,
  MAX_REINTENTOS,
  RETRASOS_MS,
  // Compatibilidad con importadores previos.
  EXCHANGE: NOMBRES_CONTRATO.exchange,
  ROUTING_KEY: NOMBRES_CONTRATO.routingKey,
  QUEUE: NOMBRES_CONTRATO.queue,
  DEAD_LETTER_QUEUE: NOMBRES_CONTRATO.dlq,
};
