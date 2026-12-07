package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import ar.edu.utn.frre.m3.application.usecase.DriverOccupancyService;
import com.fasterxml.jackson.databind.ObjectMapper;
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
import static org.hamcrest.Matchers.nullValue;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Contrato M3 2.0.0 · {@code PATCH /conductores/{id_conductor}/estado}: el conductor informa su estado, el vehículo
 * activo y la ubicación. OCUPADO no se puede pedir; DISPONIBLE exige habilitación y vehículo activo aprobados.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class PatchEstadoContractTest {

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired DriverOccupancyService occupancy;
    @Autowired JdbcTemplate jdbc;
    @Autowired EntityManager entities;
    @Autowired ar.edu.utn.frre.m3.application.port.DocumentRepository documents;

    UUID ana, car, pendingCar;
    String subject, estado;

    @BeforeEach
    void anaIsApprovedWithAnApprovedCar() {
        ana = UUID.randomUUID(); car = UUID.randomUUID(); pendingCar = UUID.randomUUID();
        subject = "ana-" + ana; estado = "/api/v1/conductores/" + ana + "/estado";
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(ana, subject, "Ana", "APPROVED", 1L, now, now));
        vehicles.saveAndFlush(new VehicleJpaEntity(car, ana, "AUTO", "AUTO", "AR", "AA123BB", "Fiat", "Cronos", 2023, "APPROVED", 1L, now, now));
        vehicles.saveAndFlush(new VehicleJpaEntity(pendingCar, ana, "AUTO", "AUTO", "AR", "AC456DD", "VW", "Gol", 2020, "PENDING", 1L, now, now));
        ar.edu.utn.frre.m3.support.ApprovedDocuments.save(documents, ana, car);
    }

    ResultActions patchAs(String json) throws Exception {
        ResultActions result = mvc.perform(patch(estado).with(user(subject)).contentType("application/json").content(json));
        entities.flush();
        return result;
    }

    int outboxMessages() {
        return jdbc.queryForObject("select count(*) from outbox o join availability_intents a on a.id=o.aggregate_id where a.driver_id=?",
                Integer.class, ana);
    }

    boolean lastAvailableSentToM4() throws Exception {
        String payload = jdbc.queryForObject("select o.payload from outbox o join availability_intents a on a.id=o.aggregate_id "
                + "where a.driver_id=? order by o.aggregate_version desc limit 1", String.class, ana);
        return new ObjectMapper().readTree(payload).get("available").asBoolean();
    }

    @Test @DisplayName("Ana aprobada con auto aprobado pide DISPONIBLE: 200 con el estado del contrato")
    void approvedDriverBecomesAvailable() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id_conductor").value(ana.toString()))
                .andExpect(jsonPath("$.estado").value("DISPONIBLE"))
                .andExpect(jsonPath("$.id_vehiculo_activo").value(car.toString()))
                .andExpect(jsonPath("$.actualizado").value(endsWith("Z")))
                .andExpect(header().exists("ETag"));
        assertEquals(1, outboxMessages());
        assertTrue(lastAvailableSentToM4());
    }

    @Test @DisplayName("OCUPADO: 409 desde DESCONECTADO; 200 desde DISPONIBLE e idempotente si ya está OCUPADO")
    void occupiedFollows301ContractRules() throws Exception {
        patchAs("{\"estado\":\"OCUPADO\"}").andExpect(status().isConflict()).andExpect(jsonPath("$.codigo").value("TRANSICION_INVALIDA"));

        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        int afterAvailable = outboxMessages();

        patchAs("{\"estado\":\"OCUPADO\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.estado").value("OCUPADO"));
        assertEquals(afterAvailable + 1, outboxMessages());
        assertFalse(lastAvailableSentToM4());

        patchAs("{\"estado\":\"OCUPADO\"}").andExpect(status().isOk())
                .andExpect(jsonPath("$.estado").value("OCUPADO"));
        assertEquals(afterAvailable + 1, outboxMessages());
    }

    @Test @DisplayName("Cuerpo vacío: 400")
    void emptyBodyIsBadRequest() throws Exception {
        patchAs("{}").andExpect(status().isBadRequest()).andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
    }

    @Test @DisplayName("Latitud sin longitud, o fuera de rango: 400")
    void incompleteOrOutOfRangeCoordinatesAreBadRequest() throws Exception {
        patchAs("{\"latitud\":-27.4}").andExpect(status().isBadRequest());
        patchAs("{\"latitud\":-95,\"longitud\":-58.9}").andExpect(status().isBadRequest());
    }

    @Test @DisplayName("Conductor no aprobado pide DISPONIBLE: 422 CONDUCTOR_NO_HABILITADO y no cambia nada")
    void notApprovedDriverGets422() throws Exception {
        UUID beto = UUID.randomUUID(); Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(beto, "beto", "Beto", "PENDING", 1L, now, now));
        mvc.perform(patch("/api/v1/conductores/" + beto + "/estado").with(user("beto")).contentType("application/json")
                        .content("{\"estado\":\"DISPONIBLE\"}"))
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.codigo").value("CONDUCTOR_NO_HABILITADO"));
        mvc.perform(get("/api/v1/conductores/" + beto + "/estado").with(user("beto"))).andExpect(jsonPath("$.estado").value("DESCONECTADO"));
    }

    @Test @DisplayName("Vehículo no aprobado como activo para DISPONIBLE: 422")
    void pendingVehicleCannotBeUsedToBecomeAvailable() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + pendingCar + "\"}")
                .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.codigo").value("CONDUCTOR_NO_HABILITADO"));
    }

    @Test @DisplayName("DISPONIBLE sin vehículo activo: 422")
    void availableWithoutVehicleIs422() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\"}").andExpect(status().isUnprocessableEntity());
    }

    @Test @DisplayName("Vehículo que no es de Ana: 404 NO_ENCONTRADO")
    void foreignVehicleIs404() throws Exception {
        patchAs("{\"id_vehiculo_activo\":\"" + UUID.randomUUID() + "\"}")
                .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }

    @Test @DisplayName("id_vehiculo_activo null explícito lo quita; si el campo no viene, se conserva")
    void explicitNullVehicleRemovesItButAbsentKeepsIt() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        patchAs("{\"latitud\":-27.40,\"longitud\":-58.90}")
                .andExpect(jsonPath("$.estado").value("DISPONIBLE")).andExpect(jsonPath("$.id_vehiculo_activo").value(car.toString()));
        patchAs("{\"id_vehiculo_activo\":null}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.estado").value("CONECTADO"))
                .andExpect(jsonPath("$.id_vehiculo_activo").value(nullValue()));
        assertFalse(lastAvailableSentToM4(), "M4 tiene que dejar de ofrecerla");
    }

    @Test @DisplayName("Cambiar a un vehículo no aprobado estando DISPONIBLE: pasa a CONECTADO")
    void switchingToAPendingVehicleDowngradesToConnected() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        patchAs("{\"id_vehiculo_activo\":\"" + pendingCar + "\"}")
                .andExpect(jsonPath("$.estado").value("CONECTADO")).andExpect(jsonPath("$.id_vehiculo_activo").value(pendingCar.toString()));
    }

    @Test @DisplayName("Desde OCUPADO, pedir DISPONIBLE la libera y M4 recibe available=true")
    void availableFromOccupiedReleasesAndM4GetsAvailableTrue() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        occupancy.occupy(ana, "corr"); entities.flush(); entities.clear();
        mvc.perform(get(estado).with(user(subject))).andExpect(jsonPath("$.estado").value("OCUPADO"));
        assertFalse(lastAvailableSentToM4());

        patchAs("{\"estado\":\"DISPONIBLE\"}").andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("DISPONIBLE"));
        assertTrue(lastAvailableSentToM4());
    }

    @Test @DisplayName("CONECTADO se acepta siempre, también desde OCUPADO")
    void connectedIsAlwaysAcceptedEvenFromOccupied() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        occupancy.occupy(ana, "corr"); entities.flush(); entities.clear();
        patchAs("{\"estado\":\"CONECTADO\"}").andExpect(status().isOk()).andExpect(jsonPath("$.estado").value("CONECTADO"));
    }

    @Test @DisplayName("Coordenadas informadas: se guardan con la hora del servidor y GET /ubicacion las devuelve")
    void reportedCoordinatesAreStoredWithServerTime() throws Exception {
        Instant before = Instant.now().truncatedTo(ChronoUnit.MILLIS);
        patchAs("{\"estado\":\"CONECTADO\",\"latitud\":-27.4511,\"longitud\":-58.9867}").andExpect(status().isOk());
        String json = mvc.perform(get("/api/v1/conductores/" + ana + "/ubicacion").with(user(subject)))
                .andExpect(jsonPath("$.latitud").value(-27.4511)).andExpect(jsonPath("$.longitud").value(-58.9867))
                .andReturn().getResponse().getContentAsString();
        Instant recorded = Instant.parse(new ObjectMapper().readTree(json).get("fecha_act_ubic").asText());
        assertFalse(recorded.isBefore(before));
    }

    @Test @DisplayName("Repetir el mismo PATCH no vuelve a encolar el aviso a M4")
    void repeatingTheSamePatchDoesNotEnqueueAgain() throws Exception {
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        patchAs("{\"estado\":\"DISPONIBLE\",\"id_vehiculo_activo\":\"" + car + "\"}").andExpect(status().isOk());
        assertEquals(1, outboxMessages());
    }
}
