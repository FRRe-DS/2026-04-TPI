// Recibe de M3 o de un conductor la respuesta a una oferta en POST /api/v1/ofertas/:ofertaId/responder.
//
// Es un ORQUESTADOR: no decide nada de negocio. Aplica los controles de seguridad en orden y
// llama a procesarAceptacion o procesarRechazo; después traduce el resultado a HTTP.
// Cualquier error inesperado va a next(error): el manejador final responde un 500 genérico.
const express = require("express");
const { ROLES, errores, asociarSolicitud } = require("../comun");
const {
  procesarAceptacion,
  verificarConductorDeOferta,
  esquemaParamsOferta,
  esquemaRespuestaOferta,
} = require("../asignacion");
const { procesarRechazo } = require("./procesarRechazo");
const { estadoHttpRespuesta, cuerpoHttpRespuesta } = require("./resultadosRespuesta");

// `resolverConductorId` es opcional: cómo pasar de la identidad del token al conductorId de la
// oferta (por defecto, el claim configurado en JWT_CLAIM_CONDUCTOR).
function crearRouterRespuesta({ deps, requerirRol, requerirScope, validar, resolverConductorId }) {
  const router = express.Router();
  // M3 llama con un JWT de servicio que tiene el scope pero no el claim conductor_id. Un conductor
  // llama con su JWT de usuario. Se admite cualquiera de los dos; la pertenencia de la oferta se
  // comprueba después contra el cuerpo (servicio) o contra el token (conductor).
  const conScopeM3 = typeof requerirScope === "function" ? requerirScope("m5:offers:respond") : null;
  const autorizarM3 = (req, res, next) => {
    if (!req.identidad) return next(errores.noAutenticado());
    if (!conScopeM3) return requerirRol(ROLES.CONDUCTOR)(req, res, next);
    return conScopeM3(req, res, (error) => {
      if (!error) return next();
      return requerirRol(ROLES.CONDUCTOR)(req, res, next);
    });
  };
  const esServicioM3 = (identidad) => (identidad?.scopes || []).includes("m5:offers:respond");

  router.post(
    "/ofertas/:ofertaId/responder",
    autorizarM3,
    validar({ params: esquemaParamsOferta, body: esquemaRespuestaOferta }),
    async (req, res, next) => {
      try {
        const { ofertaId } = req.validado.params;
        const cuerpo = req.validado.body;
        const oferta = await deps.ofertas.obtenerPorId(ofertaId);
        if (!oferta) throw errores.noEncontrado("La oferta no existe");

        const conductorId = esServicioM3(req.identidad)
          ? cuerpo.conductor_id
          : await verificarConductorDeOferta({
            identidad: req.identidad,
            oferta,
            resolverConductorId,
          });
        asociarSolicitud(req, oferta.solicitudId);

        if (cuerpo.conductor_id !== conductorId) {
          throw errores.prohibido("La oferta no corresponde a este conductor");
        }
        if (cuerpo.conductor_id !== oferta.conductorId) {
          throw errores.prohibido("La oferta no corresponde a este conductor");
        }
        const inconsistencias = [];
        if (cuerpo.oferta_id !== ofertaId) {
          inconsistencias.push({ campo: "body.oferta_id", mensaje: "oferta_id no coincide con la ruta" });
        }
        if (cuerpo.solicitud_id !== oferta.solicitudId) {
          inconsistencias.push({ campo: "body.solicitud_id", mensaje: "solicitud_id no corresponde a la oferta" });
        }
        if (inconsistencias.length > 0) throw errores.validacion(inconsistencias);

        const resultado = cuerpo.respuesta === "aceptado"
          ? await procesarAceptacion({ ofertaId, conductorId }, deps)
          : await procesarRechazo({ ofertaId, conductorId }, deps);

        // Contrato v1.5.3: aceptar o rechazar responde 200 { repetida }. Que el viaje todavía no exista en
        // M6 NO cambia la respuesta: la asignación ya quedó firme y el alta se reintenta en segundo plano.
        // Los conflictos siguen saliendo como 409 (ya asignada / cancelada) o 410 (oferta vencida).
        if (resultado.resultado === "asignada" || resultado.resultado === "rechazada") {
          return res.status(200).json({ repetida: Boolean(resultado.repetida) });
        }
        return res.status(estadoHttpRespuesta(resultado.resultado)).json(cuerpoHttpRespuesta(resultado));
      } catch (error) {
        return next(error);
      }
    }
  );

  return router;
}

module.exports = { crearRouterRespuesta };
