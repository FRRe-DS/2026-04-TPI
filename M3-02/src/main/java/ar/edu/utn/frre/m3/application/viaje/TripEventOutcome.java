package ar.edu.utn.frre.m3.application.viaje;

/** Qué hizo M3 con un evento de viaje de M6 (sirve para el log y para las pruebas). */
public enum TripEventOutcome {
    /** El conductor dejó de estar OCUPADO y quedó CONECTADO. */
    RELEASED,
    /** El conductor no estaba OCUPADO (por ejemplo, ya tocó "Quedar disponible"): no cambió nada. */
    NOT_OCCUPIED,
    /** El evento no es del viaje actual del conductor, o no se pudo comprobar: sigue OCUPADO. */
    NOT_CURRENT_TRIP,
    /** El evento ya se había procesado (mismo {@code eventId}). */
    DUPLICATE,
    /** M3 no conoce al conductor. */
    UNKNOWN_DRIVER,
    /** {@code TripCreated}: el vínculo solicitud → viaje quedó guardado (o ya estaba, igual). */
    LINKED,
    /** {@code TripCreated}: la solicitud ya tenía vínculo con otro viaje; no se pisa. */
    LINK_CONFLICT
}
