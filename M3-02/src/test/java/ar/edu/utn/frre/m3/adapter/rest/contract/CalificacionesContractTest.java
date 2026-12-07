package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.annotation.Transactional;
import static org.hamcrest.Matchers.endsWith;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Contrato M3 3.0.1 · {@code POST /conductores/{id_conductor}/calificaciones} y
 * {@code POST /conductores/{id_conductor}/calificaciones-cliente}.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class CalificacionesContractTest {

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;

    UUID ana, viaje;
    String subject;

    @BeforeEach
    void setUp() {
        ana = UUID.randomUUID();
        viaje = UUID.randomUUID();
        subject = "ana-" + ana;
        Instant now = Instant.now();
        drivers.saveAndFlush(new DriverJpaEntity(ana, subject, "Ana", "APPROVED", 1L, now, now));
    }

    ResultActions rate(UUID driverId, UUID idViaje, Object puntaje) throws Exception {
        return mvc.perform(post("/api/v1/conductores/" + driverId + "/calificaciones").contentType("application/json")
                .content("{\"id_viaje\":\"" + idViaje + "\",\"puntaje\":" + puntaje + "}"));
    }

    ResultActions rateCustomer(UUID driverId, UUID idViaje, UUID idCliente, int puntajeCli, String comentarioJson) throws Exception {
        String commentPart = comentarioJson == null ? "" : ",\"comentario_cli\":" + comentarioJson;
        return mvc.perform(post("/api/v1/conductores/" + driverId + "/calificaciones-cliente")
                .with(user(subject).roles("DRIVER"))
                .contentType("application/json")
                .content("{\"id_viaje\":\"" + idViaje + "\",\"id_cliente\":\"" + idCliente + "\",\"puntaje_cli\":" + puntajeCli + commentPart + "}"));
    }

    @Test @DisplayName("M6/M2 califica al conductor: 201 sin exigir oferta previa en M3")
    void m6RatesAnyTripForExistingDriver() throws Exception {
        rate(ana, viaje, 5).andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").isString())
                .andExpect(jsonPath("$.id_viaje").value(viaje.toString()))
                .andExpect(jsonPath("$.id_conductor").value(ana.toString()))
                .andExpect(jsonPath("$.puntaje").value(5))
                .andExpect(jsonPath("$.fecha").value(endsWith("Z")));
    }

    @Test @DisplayName("Calificación al conductor: reenvío idéntico 201, distinto puntaje 409, puntaje inválido 422, faltante 400, conductor inexistente 404")
    void driverRatingValidationAndIdempotency() throws Exception {
        String first = rate(ana, viaje, 4).andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        String id = new ObjectMapper().readTree(first).get("id").asText();
        rate(ana, viaje, 4).andExpect(status().isCreated()).andExpect(jsonPath("$.id").value(id));
        rate(ana, viaje, 1).andExpect(status().isConflict()).andExpect(jsonPath("$.codigo").value("CALIFICACION_DUPLICADA"));

        rate(ana, viaje, 0).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));
        rate(ana, viaje, 6).andExpect(status().isUnprocessableEntity());
        rate(ana, viaje, "\"cinco\"").andExpect(status().isBadRequest()).andExpect(jsonPath("$.codigo").value("SOLICITUD_INVALIDA"));
        mvc.perform(post("/api/v1/conductores/" + ana + "/calificaciones").contentType("application/json").content("{\"puntaje\":5}"))
                .andExpect(status().isBadRequest());
        rate(UUID.randomUUID(), viaje, 5).andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }

    @Test @DisplayName("Conductor califica al cliente: 201, idempotencia, conflicto 409 y comentario opcional null")
    void driverRatesCustomerContract301() throws Exception {
        UUID cliente = UUID.randomUUID();
        String first = rateCustomer(ana, viaje, cliente, 4, "\"Puntual y amable.\"")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").isString())
                .andExpect(jsonPath("$.id_viaje").value(viaje.toString()))
                .andExpect(jsonPath("$.id_conductor").value(ana.toString()))
                .andExpect(jsonPath("$.id_cliente").value(cliente.toString()))
                .andExpect(jsonPath("$.puntaje_cli").value(4))
                .andExpect(jsonPath("$.comentario_cli").value("Puntual y amable."))
                .andExpect(jsonPath("$.fecha").value(endsWith("Z")))
                .andReturn().getResponse().getContentAsString();
        String id = new ObjectMapper().readTree(first).get("id").asText();

        rateCustomer(ana, viaje, cliente, 4, "\"Puntual y amable.\"")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(id));
        rateCustomer(ana, viaje, cliente, 2, "\"Puntual y amable.\"")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("CALIFICACION_DUPLICADA"));
        rateCustomer(ana, viaje, cliente, 4, "\"Otro comentario\"")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.codigo").value("CALIFICACION_DUPLICADA"));

        UUID otroViaje = UUID.randomUUID();
        rateCustomer(ana, otroViaje, cliente, 5, null)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.comentario_cli").value(nullValue()));
    }

    @Test @DisplayName("Calificar cliente: puntaje/comentario fuera de rango 422 y conductor inexistente 404")
    void driverRatesCustomerValidation() throws Exception {
        UUID cliente = UUID.randomUUID();
        rateCustomer(ana, viaje, cliente, 0, null).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));
        rateCustomer(ana, viaje, cliente, 6, null).andExpect(status().isUnprocessableEntity());
        String tooLong = "\"" + "x".repeat(501) + "\"";
        rateCustomer(ana, viaje, cliente, 4, tooLong).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.codigo").value("DATOS_INVALIDOS"));
        rateCustomer(UUID.randomUUID(), viaje, cliente, 4, null).andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }
}
