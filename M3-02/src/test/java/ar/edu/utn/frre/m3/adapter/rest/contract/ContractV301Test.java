package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.solicitud.*;
import ar.edu.utn.frre.m3.support.ApprovedDocuments;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Cambios del PR 22, commit f8b73fb: sin M5/M6 ejecutándose y con el circuito 2.0 desactivado. */
@SpringBootTest @AutoConfigureMockMvc @ActiveProfiles("test") @Transactional
@TestPropertySource(properties = {"m3.legacy-offers-enabled=false", "m3.integration.m5-base-url=http://127.0.0.1:9",
        "m3.integration.m6-base-url=http://127.0.0.1:9"})
class ContractV301Test {
    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired DocumentRepository documents;
    @Autowired SolicitudRepository offers;
    @Autowired JdbcTemplate jdbc;
    private final ObjectMapper json = new ObjectMapper();
    UUID driver, vehicle;
    String subject, path;

    @BeforeEach void prepareDriver() {
        driver = UUID.randomUUID(); vehicle = UUID.randomUUID(); subject = "v301-" + driver;
        path = "/api/v1/conductores/" + driver;
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(driver, subject, "Demo", "APPROVED", 1L, now, now));
        vehicles.saveAndFlush(new VehicleJpaEntity(vehicle, driver, "AUTO", "AUTO", "AR", "V301TEST", "Fiat", "Cronos", 2023, "APPROVED", 1L, now, now));
        ApprovedDocuments.save(documents, driver, vehicle);
    }

    ResultActions state(String body) throws Exception {
        return mvc.perform(patch(path + "/estado").with(user(subject).roles("DRIVER")).contentType("application/json").content(body));
    }

    int messages() {
        return jdbc.queryForObject("select count(*) from outbox o join availability_intents a on a.id=o.aggregate_id where a.driver_id=?", Integer.class, driver);
    }

    Map<String, Object> batch(UUID request, Instant until, List<Map<String, String>> items) {
        return Map.of("solicitud_id", request.toString(), "origen_latitud", -27.4511, "origen_longitud", -58.9867,
                "destino_latitud", -27.4698, "destino_longitud", -58.9506, "tipo_vehiculo", "AUTO", "ofertas", items, "vence_en", until.toString());
    }

    Map<String, String> item(UUID offer, UUID owner) { return Map.of("oferta_id", offer.toString(), "conductor_id", owner.toString()); }
    ResultActions sendBatch(Map<String, Object> body) throws Exception {
        return mvc.perform(post("/api/v1/solicitudes/ofertas/lotes").with(user("m5").roles("SERVICIO"))
                .contentType("application/json").content(json.writeValueAsString(body)));
    }

    @Test void busyRequiresAvailableAndRepeatedPatchChangesNothing() throws Exception {
        state("{\"estado\":\"OCUPADO\"}").andExpect(status().isConflict()).andExpect(jsonPath("$.codigo").value("TRANSICION_INVALIDA"));
        state("{\"estado\":\"CONECTADO\"}").andExpect(status().isOk());
        state("{\"estado\":\"OCUPADO\"}").andExpect(status().isConflict());
        state("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + vehicle + "\"}").andExpect(status().isOk());
        String tag = state("{\"estado\":\"OCUPADO\"}").andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("OCUPADO"))
                .andReturn().getResponse().getHeader("ETag");
        int count = messages();
        state("{\"estado\":\"OCUPADO\"}").andExpect(status().isOk()).andExpect(header().string("ETag", tag));
        assertEquals(count, messages());
        String payload = jdbc.queryForObject("select payload from outbox where aggregate_id=(select id from availability_intents where driver_id=?) order by aggregate_version desc limit 1", String.class, driver);
        assertFalse(json.readTree(payload).get("available").asBoolean());
        state("{\"estado\":\"DISPONIBLE\"}").andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("DISPONIBLE"));
    }

    @Test void batchAcceptsOfflineDriverAndListsTheExactNewFields() throws Exception {
        UUID request = UUID.randomUUID(), offer = UUID.randomUUID();
        var body = batch(request, Instant.now().plusSeconds(60).truncatedTo(ChronoUnit.MILLIS), List.of(item(offer, driver)));
        sendBatch(body).andExpect(status().isOk()).andExpect(jsonPath("$.solicitud_id").value(request.toString()))
                .andExpect(jsonPath("$.ofertas_recibidas").value(1));
        sendBatch(body).andExpect(status().isOk());
        String result = mvc.perform(get(path + "/solicitudes").with(user(subject).roles("DRIVER"))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].oferta_id").value(offer.toString()))
                .andExpect(jsonPath("$[0].tipo_vehiculo").value("AUTO")).andReturn().getResponse().getContentAsString();
        var keys = new HashSet<String>(); json.readTree(result).get(0).fieldNames().forEachRemaining(keys::add);
        assertEquals(Set.of("oferta_id", "solicitud_id", "id_conductor", "tipo_vehiculo", "origen_latitud", "origen_longitud",
                "destino_latitud", "destino_longitud", "estado", "vence_en"), keys);
        assertEquals(1, offers.findByDriver(driver).size());
        mvc.perform(get(path + "/solicitudes?estado=ACEPTADO").with(user(subject))).andExpect(status().isBadRequest());
    }

    @Test void expiredIdenticalBatchIsStillIdempotent() throws Exception {
        UUID request = UUID.randomUUID(), offer = UUID.randomUUID();
        Instant until = Instant.now().minusSeconds(30).truncatedTo(ChronoUnit.MILLIS);
        offers.insert(new Solicitud(UUID.randomUUID(), driver, offer, null, request, "PASAJEROS",
                new PuntoViaje(-27.4511, -58.9867, null), new PuntoViaje(-27.4698, -58.9506, null),
                EstadoSolicitud.PENDIENTE, until, null, null, until.minusSeconds(30), 0, "AUTO"));
        sendBatch(batch(request, until, List.of(item(offer, driver)))).andExpect(status().isOk()).andExpect(jsonPath("$.ofertas_recibidas").value(1));
        assertEquals(1, offers.findByDriver(driver).size());
    }

    @Test void mixedBatchKeepsExistingAndAddsOnlyTheNewOffer() throws Exception {
        UUID request = UUID.randomUUID(), first = UUID.randomUUID(), second = UUID.randomUUID(), other = UUID.randomUUID();
        Instant until = Instant.now().plusSeconds(60).truncatedTo(ChronoUnit.MILLIS);
        drivers.saveAndFlush(new DriverJpaEntity(other, "v301-other-" + other, "Otro", "PENDING", 1L, Instant.now(), Instant.now()));
        sendBatch(batch(request, until, List.of(item(first, driver)))).andExpect(status().isOk());
        sendBatch(batch(request, until, List.of(item(first, driver), item(second, other)))).andExpect(status().isOk())
                .andExpect(jsonPath("$.ofertas_recibidas").value(2));
        assertEquals(1, offers.findByDriver(driver).size());
        assertEquals(1, offers.findByDriver(other).size());
    }

    @Test void batchWithUnknownDriverRollsBackEverything() throws Exception {
        sendBatch(batch(UUID.randomUUID(), Instant.now().plusSeconds(60), List.of(item(UUID.randomUUID(), driver), item(UUID.randomUUID(), UUID.randomUUID()))))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
        assertTrue(offers.findByDriver(driver).isEmpty());
    }

    @Test void repeatedDriverOrTooManyOffersIsInvalid() throws Exception {
        var items = List.of(item(UUID.randomUUID(), driver), item(UUID.randomUUID(), driver));
        sendBatch(batch(UUID.randomUUID(), Instant.now().plusSeconds(60), items)).andExpect(status().isUnprocessableEntity());
        UUID repeated = UUID.randomUUID();
        sendBatch(batch(UUID.randomUUID(), Instant.now().plusSeconds(60), List.of(item(repeated, driver), item(repeated, UUID.randomUUID()))))
                .andExpect(status().isUnprocessableEntity());
        sendBatch(batch(UUID.randomUUID(), Instant.now().plusSeconds(60), Collections.nCopies(51, item(UUID.randomUUID(), driver))))
                .andExpect(status().isUnprocessableEntity());
        assertTrue(offers.findByDriver(driver).isEmpty());
    }

    @Test void changingVehicleTypeOnTheSameOfferConflicts() throws Exception {
        var body = new HashMap<>(batch(UUID.randomUUID(), Instant.now().plusSeconds(60).truncatedTo(ChronoUnit.MILLIS), List.of(item(UUID.randomUUID(), driver))));
        sendBatch(body).andExpect(status().isOk());
        body.put("tipo_vehiculo", "MOTO");
        sendBatch(body).andExpect(status().isConflict()).andExpect(jsonPath("$.codigo").value("SOLICITUD_DUPLICADA"));
    }

    @Test void m2CanRateATripWithoutAnyLocalOffer() throws Exception {
        mvc.perform(post(path + "/calificaciones").with(user("m2").roles("SERVICIO")).contentType("application/json")
                .content(json.writeValueAsString(Map.of("id_viaje", UUID.randomUUID(), "puntaje", 5))))
                .andExpect(status().isCreated()).andExpect(header().exists("ETag"));
        mvc.perform(post(path + "/calificaciones").with(user("m2").roles("SERVICIO")).contentType("application/json")
                .content(json.writeValueAsString(Map.of("id_viaje", UUID.randomUUID(), "puntaje", 4294967297L))))
                .andExpect(status().isUnprocessableEntity());
    }

    ResultActions rate(Map<String, Object> body, String actor, String role) throws Exception {
        return mvc.perform(post(path + "/calificaciones-cliente").with(user(actor).roles(role)).contentType("application/json")
                .content(json.writeValueAsString(body)));
    }

    @Test void customerRatingIsIdempotentAndDoesNotRequireM6() throws Exception {
        UUID trip = UUID.randomUUID(), client = UUID.randomUUID();
        Map<String, Object> body = new HashMap<>(Map.of("id_viaje", trip.toString(), "id_cliente", client.toString(), "puntaje_cli", 5, "comentario_cli", "Todo bien"));
        String first = rate(body, subject, "DRIVER").andExpect(status().isCreated()).andExpect(jsonPath("$.id_cliente").value(client.toString()))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(first).get("id").asText();
        rate(body, subject, "DRIVER").andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(id));
        body.put("comentario_cli", "Otro comentario");
        rate(body, subject, "DRIVER").andExpect(status().isConflict()).andExpect(jsonPath("$.codigo").value("CALIFICACION_DUPLICADA"));
    }

    @Test void customerRatingChecksScoreAndOwnershipAndAllowsOperator() throws Exception {
        Map<String, Object> body = new HashMap<>(Map.of("id_viaje", UUID.randomUUID(), "id_cliente", UUID.randomUUID(), "puntaje_cli", 0));
        rate(body, subject, "DRIVER").andExpect(status().isUnprocessableEntity()).andExpect(content().contentTypeCompatibleWith("application/problem+json"));
        body.put("puntaje_cli", 5);
        rate(body, "otro-conductor", "DRIVER").andExpect(status().isForbidden());
        rate(body, "operador", "OPERATOR").andExpect(status().isCreated());
    }

    @Test void oldOfferResponsesAreDisabledByDefault() throws Exception {
        mvc.perform(post("/api/v1/solicitudes/" + UUID.randomUUID()).with(user(subject).roles("DRIVER"))
                .contentType("application/json").content("{}"))
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }
}
