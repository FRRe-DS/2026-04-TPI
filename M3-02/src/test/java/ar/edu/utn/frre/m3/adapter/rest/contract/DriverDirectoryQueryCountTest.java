package ar.edu.utn.frre.m3.adapter.rest.contract;

import ar.edu.utn.frre.m3.adapter.persistence.entity.AvailabilityIntentJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataAvailabilityIntentRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import ar.edu.utn.frre.m3.application.calificacion.CalificacionConductor;
import ar.edu.utn.frre.m3.application.calificacion.DriverRatingRepository;
import ar.edu.utn.frre.m3.application.location.DriverLocation;
import ar.edu.utn.frre.m3.application.port.DocumentRepository;
import ar.edu.utn.frre.m3.application.port.DriverLocationRepository;
import ar.edu.utn.frre.m3.domain.Document;
import ar.edu.utn.frre.m3.domain.IntentStatus;
import ar.edu.utn.frre.m3.domain.ReviewDecision;
import ar.edu.utn.frre.m3.domain.ServiceType;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.persistence.EntityManager;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.datasource.DelegatingDataSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Rendimiento de {@code GET /conductores} (contrato M3 2.0.0), el cuello de botella que mostró k6 con 50 usuarios.
 *
 * <p>M4 lo consulta seguido con {@code ?estado=DISPONIBLE&habilitado=true}. Antes armaba cada conductor por separado
 * (unas 8 consultas por conductor), así que la respuesta tardaba más cuantos más conductores había. Ahora junta los
 * datos de todos con un número fijo de consultas. Esta prueba cuenta las sentencias SQL que ejecuta el pedido.
 */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
class DriverDirectoryQueryCountTest {

    static final String K6_QUERY = "/api/v1/conductores?estado=DISPONIBLE&habilitado=true";

    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    @Autowired SpringDataVehicleRepository vehicles;
    @Autowired SpringDataAvailabilityIntentRepository intents;
    @Autowired DocumentRepository documents;
    @Autowired DriverLocationRepository locations;
    @Autowired DriverRatingRepository ratings;
    @Autowired EntityManager entities;

    @Test @DisplayName("Con 3 o con 13 conductores disponibles, GET /conductores hace las mismas consultas a la base")
    void listQueriesDoNotGrowWithTheNumberOfDrivers() throws Exception {
        for (int i = 0; i < 3; i++) seedAvailableDriver();
        int withThree = statementsFor(K6_QUERY);
        int withThreeNoFilter = statementsFor("/api/v1/conductores");

        for (int i = 0; i < 10; i++) seedAvailableDriver();
        assertEquals(withThree, statementsFor(K6_QUERY), "consulta de M4/k6 (estado=DISPONIBLE&habilitado=true)");
        assertEquals(withThreeNoFilter, statementsFor("/api/v1/conductores"), "listado sin filtros");
    }

    @Test @DisplayName("El listado muestra a cada conductor igual que GET /conductores/{id}")
    void listedDriverEqualsTheSingleDriverView() throws Exception {
        UUID ana = seedAvailableDriver();
        JsonNode single = json("/api/v1/conductores/" + ana);
        JsonNode listed = null;
        for (JsonNode n : json(K6_QUERY)) if (n.get("id").asText().equals(ana.toString())) listed = n;
        assertNotNull(listed, "Ana está disponible y habilitada: tiene que aparecer en la consulta de M4");
        assertEquals(single, listed);
        assertEquals("DISPONIBLE", listed.get("estado").asText());
        assertEquals(4.0, listed.get("puntaje_promedio").asDouble());
        assertEquals(1, listed.get("cantidad_calificaciones").asInt());
        assertEquals(-27.4511, listed.get("latitud").asDouble());
        assertEquals("LICENCIA", listed.get("documentos").get(0).get("tipo").asText());
    }

    /** Conductor aprobado, con auto aprobado, licencia vigente, disponible, con ubicación guardada y una calificación. */
    UUID seedAvailableDriver() {
        Instant now = Instant.now();
        UUID id = UUID.randomUUID(), car = UUID.randomUUID();
        var driver = new DriverJpaEntity(id, "carga-" + id, "Conductor Carga", "APPROVED", 1L, now, now);
        driver.setFirstName("Conductor"); driver.setLastName("Carga");
        drivers.saveAndFlush(driver);
        var auto = new VehicleJpaEntity(car, id, "AUTO", "AUTO", "AR", "P" + id.toString().substring(0, 8), "Toyota", "Corolla",
                2022, "APPROVED", 1L, now, now);
        auto.setServiceCategories("STANDARD");
        vehicles.saveAndFlush(auto);
        var license = Document.createPendingLicense(id, "LIC-" + id.toString().substring(0, 8), now.minusSeconds(86_400),
                now.plusSeconds(86_400 * 365), Set.of(ServiceType.AUTO), null, 1, 1);
        license.review(ReviewDecision.APPROVED, "ok", "operator", 1);
        documents.save(license);
        intents.saveAndFlush(new AvailabilityIntentJpaEntity(UUID.randomUUID(), id, car, true, true, IntentStatus.APPLIED,
                1, 1L, now, now, now));
        locations.save(new DriverLocation(id, -27.4511, -58.9867, now));
        ratings.insert(new CalificacionConductor(UUID.randomUUID(), UUID.randomUUID(), id, 4, now));
        entities.flush();
        return id;
    }

    int statementsFor(String url) throws Exception {
        entities.flush();
        StatementCounter.start();
        try {
            mvc.perform(get(url).with(user("operador").roles("OPERATOR"))).andExpect(status().isOk());
        } finally {
            StatementCounter.stop();
        }
        return StatementCounter.count();
    }

    JsonNode json(String url) throws Exception {
        return new ObjectMapper().readTree(mvc.perform(get(url).with(user("operador").roles("OPERATOR")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    /** Cuenta las sentencias SQL preparadas por el hilo de la prueba (los procesos programados corren en otros hilos). */
    static final class StatementCounter {
        private static volatile Thread measured;
        private static final AtomicInteger statements = new AtomicInteger();

        static void start() { statements.set(0); measured = Thread.currentThread(); }
        static void stop() { measured = null; }
        static int count() { return statements.get(); }

        static Connection counting(Connection real) {
            return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(), new Class<?>[]{Connection.class},
                    (proxy, method, args) -> {
                        String name = method.getName();
                        if ((name.startsWith("prepare") || name.equals("createStatement")) && Thread.currentThread() == measured) {
                            statements.incrementAndGet();
                        }
                        try {
                            return method.invoke(real, args);
                        } catch (InvocationTargetException e) {
                            throw e.getCause();
                        }
                    });
        }
    }

    static final class CountingDataSource extends DelegatingDataSource {
        CountingDataSource(DataSource target) { super(target); }
        @Override public Connection getConnection() throws SQLException {
            return StatementCounter.counting(super.getConnection());
        }
        @Override public Connection getConnection(String username, String password) throws SQLException {
            return StatementCounter.counting(super.getConnection(username, password));
        }
    }

    @TestConfiguration
    static class CountStatements {
        @Bean
        static BeanPostProcessor countingDataSource() {
            return new BeanPostProcessor() {
                @Override public Object postProcessAfterInitialization(Object bean, String beanName) {
                    return bean instanceof DataSource ds && !(bean instanceof CountingDataSource) ? new CountingDataSource(ds) : bean;
                }
            };
        }
    }
}
