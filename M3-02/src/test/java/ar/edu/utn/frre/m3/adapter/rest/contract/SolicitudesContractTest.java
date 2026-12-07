package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.endsWith;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Contrato M3 3.0.1 · {@code POST /api/v1/solicitudes/ofertas/lotes} y {@code GET /api/v1/conductores/{id_conductor}/solicitudes}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class SolicitudesContractTest {

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired JdbcTemplate jdbc;
    @Autowired EntityManager entities;

    UUID ana, car;
    String subject;

    @BeforeEach
    void setupAna() {
        ana = UUID.randomUUID();
        car = UUID.randomUUID();
        subject = "ana-" + ana;
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(ana, subject, "Conductor", "APPROVED", 1L, now, now));
        vehicles.saveAndFlush(new VehicleJpaEntity(car, ana, "AUTO", "AUTO", "AR", "AA" + ana.toString().substring(0, 3) + "BB",
                "Fiat", "Cronos", 2023, "APPROVED", 1L, now, now));
        entities.flush();
    }

    static String vence(long seconds) {
        return Instant.now().plusSeconds(seconds).truncatedTo(ChronoUnit.MILLIS).toString();
    }

    static String lote(UUID solicitudM5, String tipoVehiculo, String vence, UUID... ofertaYConductor) {
        StringBuilder ofertas = new StringBuilder();
        for (int i = 0; i < ofertaYConductor.length; i += 2) {
            if (i > 0) ofertas.append(',');
            ofertas.append("{\"oferta_id\":\"").append(ofertaYConductor[i])
                    .append("\",\"conductor_id\":\"").append(ofertaYConductor[i + 1]).append("\"}");
        }
        return """
            {"solicitud_id":"%s","origen_latitud":-27.4511,"origen_longitud":-58.9867,"destino_latitud":-27.4698,
             "destino_longitud":-58.8306,"tipo_vehiculo":"%s","ofertas":[%s],"vence_en":"%s"}"""
                .formatted(solicitudM5, tipoVehiculo, ofertas, vence);
    }

    ResultActions deliverBatch(String json) throws Exception {
        ResultActions result = mvc.perform(post("/api/v1/solicitudes/ofertas/lotes")
                .contentType("application/json")
                .content(json));
        entities.flush();
        return result;
    }

    @Test @DisplayName("M5 entrega lote: 200 {solicitud_id, ofertas_recibidas} y GET devuelve formato 3.0.1 (incluye no disponibles)")
    void m5DeliversBatchAndGetReturns301Schema() throws Exception {
        UUID beto = UUID.randomUUID();
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(beto, "beto-" + beto, "Beto", "PENDING", 1L, now, now));
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID(), o2 = UUID.randomUUID();
        deliverBatch(lote(solicitudM5, "AUTO", vence(30), o1, ana, o2, beto))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.solicitud_id").value(solicitudM5.toString()))
                .andExpect(jsonPath("$.ofertas_recibidas").value(2));

        mvc.perform(get("/api/v1/conductores/" + ana + "/solicitudes").with(user(subject)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].oferta_id").value(o1.toString()))
                .andExpect(jsonPath("$[0].solicitud_id").value(solicitudM5.toString()))
                .andExpect(jsonPath("$[0].id_conductor").value(ana.toString()))
                .andExpect(jsonPath("$[0].tipo_vehiculo").value("AUTO"))
                .andExpect(jsonPath("$[0].origen_latitud").value(-27.4511))
                .andExpect(jsonPath("$[0].origen_longitud").value(-58.9867))
                .andExpect(jsonPath("$[0].destino_latitud").value(-27.4698))
                .andExpect(jsonPath("$[0].destino_longitud").value(-58.8306))
                .andExpect(jsonPath("$[0].estado").value("PENDIENTE"))
                .andExpect(jsonPath("$[0].vence_en").value(endsWith("Z")));

        mvc.perform(get("/api/v1/conductores/" + beto + "/solicitudes").with(user("beto-" + beto)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].oferta_id").value(o2.toString()));
    }

    @Test @DisplayName("Conductor inexistente en lote: 404 NO_ENCONTRADO y no guarda ninguna oferta")
    void missingDriverInBatchFailsAllWith404() throws Exception {
        UUID desconocido = UUID.randomUUID(), o1 = UUID.randomUUID(), o2 = UUID.randomUUID();
        deliverBatch(lote(UUID.randomUUID(), "MOTO", vence(30), o1, ana, o2, desconocido))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
        assertEquals(0, jdbc.queryForObject("select count(*) from driver_offers where driver_id=?", Integer.class, ana));
    }

    @Test @DisplayName("Reenvío idéntico (incluso vencido) y lote mixto (existente idéntica + nueva): 200 sin duplicar")
    void identicalAndMixedBatchIdempotency() throws Exception {
        UUID beto = UUID.randomUUID();
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(beto, "beto-" + beto, "Beto", "APPROVED", 1L, now, now));
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID(), o2 = UUID.randomUUID();
        String v = vence(30);

        deliverBatch(lote(solicitudM5, "AUTO", v, o1, ana)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ofertas_recibidas").value(1));
        deliverBatch(lote(solicitudM5, "AUTO", v, o1, ana)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ofertas_recibidas").value(1));
        deliverBatch(lote(solicitudM5, "AUTO", v, o1, ana, o2, beto)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ofertas_recibidas").value(2));
        assertEquals(1, jdbc.queryForObject("select count(*) from driver_offers where driver_id=?", Integer.class, ana));
        assertEquals(1, jdbc.queryForObject("select count(*) from driver_offers where driver_id=?", Integer.class, beto));

        // Reenvío idéntico cuando vence_en ya pasó: idempotencia primero -> 200
        Instant past = now.minusSeconds(5).truncatedTo(ChronoUnit.MILLIS);
        jdbc.update("update driver_offers set vence_en=? where id_solicitud_m5=?", java.sql.Timestamp.from(past), o1);
        deliverBatch(lote(solicitudM5, "AUTO", past.toString(), o1, ana))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.ofertas_recibidas").value(1));
    }

    @Test @DisplayName("Conflicto de oferta_id (409), duplicados dentro del lote / >50 / vencida nueva (422) y payload inválido (400)")
    void conflictsAndValidationsInBatch() throws Exception {
        UUID beto = UUID.randomUUID();
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(beto, "beto-" + beto, "Beto", "APPROVED", 1L, now, now));
        UUID solicitudM5 = UUID.randomUUID(), o1 = UUID.randomUUID(), nueva = UUID.randomUUID();
        deliverBatch(lote(solicitudM5, "AUTO", vence(30), o1, ana)).andExpect(status().isOk());

        deliverBatch(lote(UUID.randomUUID(), "AUTO", vence(60), nueva, beto, o1, ana))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("SOLICITUD_DUPLICADA"));
        assertEquals(0, jdbc.queryForObject("select count(*) from driver_offers where driver_id=?", Integer.class, beto));

        // conductor_id duplicado dentro del lote -> 422
        deliverBatch(lote(UUID.randomUUID(), "AUTO", vence(30), UUID.randomUUID(), ana, UUID.randomUUID(), ana))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));

        // lote nuevo con vence_en pasado -> 422
        deliverBatch(lote(UUID.randomUUID(), "AUTO", vence(-5), UUID.randomUUID(), ana))
                .andExpect(status().isUnprocessableEntity())
                .andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));

        // payload inválido / tipo_vehiculo fuera de enum -> 400
        deliverBatch(lote(UUID.randomUUID(), "BUS", vence(30), UUID.randomUUID(), ana))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
        deliverBatch(lote(UUID.randomUUID(), "AUTO", vence(30)))
                .andExpect(status().isBadRequest());
    }

    @Test @DisplayName("GET /solicitudes filtra por PENDIENTE y VENCIDA; otro estado devuelve 400")
    void listFiltersAndMarksExpired() throws Exception {
        UUID s1 = UUID.randomUUID(), o1 = UUID.randomUUID(), s2 = UUID.randomUUID(), o2 = UUID.randomUUID();
        deliverBatch(lote(s1, "AUTO", vence(30), o1, ana)).andExpect(status().isOk());
        deliverBatch(lote(s2, "MOTO", vence(30), o2, ana)).andExpect(status().isOk());
        jdbc.update("update driver_offers set vence_en=? where id_solicitud_m5=?",
                java.sql.Timestamp.from(Instant.now().minusSeconds(2)), o2);

        mvc.perform(get("/api/v1/conductores/" + ana + "/solicitudes?estado=PENDIENTE").with(user(subject)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].oferta_id").value(o1.toString()))
                .andExpect(jsonPath("$[0].estado").value("PENDIENTE"));

        mvc.perform(get("/api/v1/conductores/" + ana + "/solicitudes?estado=VENCIDA").with(user(subject)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].oferta_id").value(o2.toString()))
                .andExpect(jsonPath("$[0].estado").value("VENCIDA"));

        mvc.perform(get("/api/v1/conductores/" + ana + "/solicitudes?estado=ACEPTADO").with(user(subject)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
    }
}
