package ar.edu.utn.frre.m3.e2e;

import ar.edu.utn.frre.m3.adapter.integration.ServiceTokenProvider;
import ar.edu.utn.frre.m3.adapter.persistence.entity.VehicleJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataVehicleRepository;
import ar.edu.utn.frre.m3.application.usecase.DeliverAvailabilityService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;

/**
 * Prueba End-to-End (E2E) del ciclo completo de vida del conductor en M3 sobre:
 * <ul>
 *   <li>Servidor HTTP embebido real ({@code RANDOM_PORT} + {@link TestRestTemplate}).</li>
 *   <li>Perfil {@code production} con validación JWT RSA contra servidor JWKS embebido.</li>
 *   <li>PostgreSQL real con migraciones Flyway ({@code ddl-auto=validate}) y commits reales
 *       (sin {@code @Transactional} envolvente).</li>
 *   <li>Contratos de integración con M4 (stub HTTP + {@code outbox} + worker) y M5/T7.</li>
 * </ul>
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles({"test", "production"})
@EnabledIfEnvironmentVariable(named = "M3_PG_TEST_URL", matches = ".+")
class DriverEndToEndFlowTest {

    private static final String ISSUER = "https://m1.example.test/realms/m3";
    private static final String AUDIENCE = "m3-service";
    private static final RSAKey RSA_KEY;
    private static final HttpServer JWKS_SERVER;
    private static final StubM4Server FAKE_M4;

    static {
        try {
            RSA_KEY = new RSAKeyGenerator(2048).keyID("e2e-test-key").generate();
            JWKS_SERVER = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            JWKS_SERVER.createContext("/jwks", exchange -> {
                byte[] body = new JWKSet(RSA_KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                exchange.getResponseBody().write(body);
                exchange.close();
            });
            JWKS_SERVER.start();
            FAKE_M4 = StubM4Server.start();
        } catch (Exception ex) {
            throw new ExceptionInInitializerError(ex);
        }
    }

    @DynamicPropertySource
    static void registerDynamicProperties(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> System.getenv("M3_PG_TEST_URL"));
        registry.add("spring.datasource.username", () -> System.getenv().getOrDefault("M3_PG_TEST_USER", "m3_user"));
        registry.add("spring.datasource.password", () -> System.getenv().getOrDefault("M3_PG_TEST_PASSWORD", "m3_password"));
        registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
        registry.add("spring.jpa.database-platform", () -> "org.hibernate.dialect.PostgreSQLDialect");
        registry.add("spring.flyway.enabled", () -> true);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("OIDC_ISSUER", () -> ISSUER);
        registry.add("OIDC_JWKS_URI", () -> "http://127.0.0.1:" + JWKS_SERVER.getAddress().getPort() + "/jwks");
        registry.add("OIDC_AUDIENCE", () -> AUDIENCE);
        registry.add("m3.integration.m4-base-url", FAKE_M4::baseUrl);
    }

    @AfterAll
    static void stopEmbeddedServers() {
        JWKS_SERVER.stop(0);
        FAKE_M4.stop();
    }

    @Autowired
    private TestRestTemplate rest;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private SpringDataVehicleRepository vehicleRepository;

    @Autowired
    private DeliverAvailabilityService deliverAvailabilityService;

    @MockBean
    private ServiceTokenProvider serviceTokenProvider;

    private final List<UUID> createdDrivers = new ArrayList<>();

    @BeforeEach
    void setUp() {
        rest.getRestTemplate().setRequestFactory(new JdkClientHttpRequestFactory());
        FAKE_M4.reset();
        when(serviceTokenProvider.token(anyString())).thenReturn("e2e-m4-service-token");
    }

    @AfterEach
    void cleanUpDatabase() {
        for (UUID driverId : createdDrivers) {
            List<UUID> intentIds = jdbc.queryForList(
                    "SELECT id FROM availability_intents WHERE driver_id = ?", UUID.class, driverId);
            for (UUID intentId : intentIds) {
                jdbc.update("DELETE FROM outbox WHERE aggregate_id = ?", intentId);
            }
            jdbc.update("DELETE FROM availability_intents WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM qualification_decisions WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM customer_ratings WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM audit_log WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM document_service_types WHERE document_id IN (SELECT id FROM documents WHERE driver_id = ?)", driverId);
            jdbc.update("DELETE FROM documents WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM vehicle_services WHERE vehicle_id IN (SELECT id FROM vehicles WHERE driver_id = ?)", driverId);
            jdbc.update("DELETE FROM vehicles WHERE driver_id = ?", driverId);
            jdbc.update("DELETE FROM idempotency_records WHERE request_path LIKE ?", "%" + driverId + "%");
            jdbc.update("DELETE FROM drivers WHERE id = ?", driverId);
        }
        createdDrivers.clear();
    }

    @Test
    @DisplayName("E2E completo: alta, documentación, calificación, disponibilidad (outbox -> M4) y contratos M4/M5/T7")
    void fullDriverLifecycleFromRegistrationToOperationalDispatch() throws Exception {
        String driverSub = "e2e-driver-" + UUID.randomUUID();
        String driverToken = signJwt(driverSub, "", "DRIVER");
        String strangerToken = signJwt("e2e-stranger-" + UUID.randomUUID(), "", "DRIVER");
        String operatorToken = signJwt("e2e-operator-" + UUID.randomUUID(), "", "OPERATOR");
        String m4ServiceToken = signJwt("m4-grupo-03", "", "UBICACION-BE");
        String eligibilityScopeToken = signJwt("m4-m5-client", "m3:eligibility:read", "");

        // 1. Seguridad: sin token -> 401; identidad distinta -> 403
        ResponseEntity<JsonNode> unauthRes = rest.postForEntity(
                "/api/v1/drivers",
                jsonEntity(Map.of("identitySubject", driverSub, "name", "Ana E2E"), null),
                JsonNode.class);
        assertEquals(HttpStatus.UNAUTHORIZED, unauthRes.getStatusCode());

        ResponseEntity<JsonNode> wrongSubRes = rest.postForEntity(
                "/api/v1/drivers",
                jsonEntity(Map.of("identitySubject", driverSub, "name", "Ana E2E"), strangerToken),
                JsonNode.class);
        assertEquals(HttpStatus.FORBIDDEN, wrongSubRes.getStatusCode());

        // 2. HU-01 & HU-02: Alta de conductor y verificación de perfil + duplicado 409
        ResponseEntity<JsonNode> createRes = rest.postForEntity(
                "/api/v1/drivers",
                jsonEntity(Map.of("identitySubject", driverSub, "name", "Ana E2E"), driverToken),
                JsonNode.class);
        assertEquals(HttpStatus.CREATED, createRes.getStatusCode());
        assertNotNull(createRes.getBody());
        UUID driverId = UUID.fromString(createRes.getBody().get("id").asText());
        createdDrivers.add(driverId);
        assertEquals("PENDING", createRes.getBody().get("qualificationStatus").asText());
        String currentEtag = requireQuotedEtag(createRes.getHeaders(), createRes.getBody().get("version").asLong());
        assertEquals("\"1\"", currentEtag);

        ResponseEntity<JsonNode> duplicateRes = rest.postForEntity(
                "/api/v1/drivers",
                jsonEntity(Map.of("identitySubject", driverSub, "name", "Ana E2E"), driverToken),
                JsonNode.class);
        assertEquals(HttpStatus.CONFLICT, duplicateRes.getStatusCode());
        assertEquals("DRIVER_ALREADY_EXISTS", duplicateRes.getBody().get("code").asText());

        ResponseEntity<JsonNode> meRes = rest.exchange(
                "/api/v1/me/driver",
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(driverToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, meRes.getStatusCode());
        assertEquals(driverId.toString(), meRes.getBody().get("id").asText());

        // 3. HU-05 & HU-07: Licencia de conducir + revisión de operador + controles 403/412/409
        Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        String issuedAt = now.minus(10, ChronoUnit.DAYS).toString();
        String validUntil = now.plus(365, ChronoUnit.DAYS).toString();

        HttpHeaders submitLicHeaders = bearerHeaders(driverToken);
        submitLicHeaders.setContentType(MediaType.APPLICATION_JSON);
        submitLicHeaders.set(HttpHeaders.IF_MATCH, currentEtag);
        submitLicHeaders.set("Idempotency-Key", UUID.randomUUID().toString());
        ResponseEntity<JsonNode> licenseRes = rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/documents",
                new HttpEntity<>(Map.of(
                        "documentNumber", "LIC-E2E-001",
                        "issuedAt", issuedAt,
                        "validUntil", validUntil,
                        "serviceTypes", List.of("AUTO"),
                        "storageReference", "https://files.example.test/lic-e2e.pdf"), submitLicHeaders),
                JsonNode.class);
        assertEquals(HttpStatus.CREATED, licenseRes.getStatusCode());
        UUID licenseId = UUID.fromString(licenseRes.getBody().get("id").asText());
        currentEtag = requireQuotedEtag(licenseRes.getHeaders(), licenseRes.getBody().get("driverVersion").asLong());

        // Conductor no puede aprobar su propio documento -> 403
        HttpHeaders driverReviewHeaders = bearerHeaders(driverToken);
        driverReviewHeaders.setContentType(MediaType.APPLICATION_JSON);
        driverReviewHeaders.set(HttpHeaders.IF_MATCH, currentEtag);
        driverReviewHeaders.set("Idempotency-Key", UUID.randomUUID().toString());
        ResponseEntity<JsonNode> selfReviewRes = rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/documents/" + licenseId + "/reviews",
                new HttpEntity<>(Map.of("decision", "APPROVED", "reason", "Autoaprobación"), driverReviewHeaders),
                JsonNode.class);
        assertEquals(HttpStatus.FORBIDDEN, selfReviewRes.getStatusCode());

        // ETag obsoleto -> 412 Precondition Failed
        HttpHeaders staleReviewHeaders = bearerHeaders(operatorToken);
        staleReviewHeaders.setContentType(MediaType.APPLICATION_JSON);
        staleReviewHeaders.set(HttpHeaders.IF_MATCH, "\"1\"");
        staleReviewHeaders.set("Idempotency-Key", UUID.randomUUID().toString());
        ResponseEntity<JsonNode> staleReviewRes = rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/documents/" + licenseId + "/reviews",
                new HttpEntity<>(Map.of("decision", "APPROVED", "reason", "Versión vieja"), staleReviewHeaders),
                JsonNode.class);
        assertEquals(HttpStatus.PRECONDITION_FAILED, staleReviewRes.getStatusCode());

        // Aprobación válida de licencia por operador
        String reviewKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> approvedLicRes = reviewDocument(driverId, licenseId, currentEtag, reviewKey, operatorToken);
        assertEquals(HttpStatus.OK, approvedLicRes.getStatusCode());
        assertEquals("APPROVED", approvedLicRes.getBody().get("status").asText());
        currentEtag = requireQuotedEtag(approvedLicRes.getHeaders(), approvedLicRes.getBody().get("driverVersion").asLong());

        // Reuso de Idempotency-Key con distinto payload -> 409 Conflict
        HttpHeaders conflictHeaders = bearerHeaders(operatorToken);
        conflictHeaders.setContentType(MediaType.APPLICATION_JSON);
        conflictHeaders.set(HttpHeaders.IF_MATCH, currentEtag);
        conflictHeaders.set("Idempotency-Key", reviewKey);
        ResponseEntity<JsonNode> idempotencyConflictRes = rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/documents/" + licenseId + "/reviews",
                new HttpEntity<>(Map.of("decision", "REJECTED", "reason", "Cambio de payload"), conflictHeaders),
                JsonNode.class);
        assertEquals(HttpStatus.CONFLICT, idempotencyConflictRes.getStatusCode());

        // 4. HU-03, HU-04, HU-06 & HU-07: Vehículo + Seguro + Cédula aprobados
        UUID vehicleId = UUID.randomUUID();
        long driverVersionNow = Long.parseLong(currentEtag.replace("\"", ""));
        VehicleJpaEntity vehicleEntity = new VehicleJpaEntity(
                vehicleId, driverId, "AUTO", "AUTO", "AR",
                "E2E" + vehicleId.toString().substring(0, 4).toUpperCase(),
                "Toyota", "Corolla", 2024, "PENDING", driverVersionNow, Instant.now(), Instant.now());
        vehicleEntity.setColor("Blanco");
        vehicleEntity.setCapacity(4);
        vehicleEntity.setServiceCategories("STANDARD");
        vehicleRepository.saveAndFlush(vehicleEntity);

        ResponseEntity<JsonNode> vehiclesRes = rest.exchange(
                "/api/v1/drivers/" + driverId + "/vehicles",
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(driverToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, vehiclesRes.getStatusCode());
        assertEquals(1, vehiclesRes.getBody().get("items").size());

        currentEtag = submitAndApproveVehicleDocument(driverId, vehicleId, "INSURANCE", "SEG-E2E-100", issuedAt, validUntil, driverToken, operatorToken);
        currentEtag = submitAndApproveVehicleDocument(driverId, vehicleId, "VEHICLE_REGISTRATION", "CED-E2E-200", issuedAt, validUntil, driverToken, operatorToken);

        // 5. HU-08: Habilitación formal de conductor y vehículo
        currentEtag = decideQualification("/api/v1/drivers/" + driverId + "/qualification", currentEtag,
                "Conductor verificado integralmente en E2E", operatorToken);
        currentEtag = decideQualification("/api/v1/drivers/" + driverId + "/vehicles/" + vehicleId + "/qualification", currentEtag,
                "Vehículo verificado integralmente en E2E", operatorToken);
        assertNotNull(currentEtag);

        // 6. HU-10 & T7: Intención de disponibilidad -> Outbox PostgreSQL -> entrega a M4 -> APPLIED
        HttpHeaders availHeaders = bearerHeaders(driverToken);
        availHeaders.setContentType(MediaType.APPLICATION_JSON);
        availHeaders.set("Idempotency-Key", UUID.randomUUID().toString());
        ResponseEntity<JsonNode> intentRes = rest.exchange(
                "/api/v1/drivers/" + driverId + "/availability-intent",
                HttpMethod.PUT,
                new HttpEntity<>(Map.of("vehicleId", vehicleId, "connected", true, "available", true), availHeaders),
                JsonNode.class);
        assertEquals(HttpStatus.ACCEPTED, intentRes.getStatusCode());
        assertEquals("PENDING", intentRes.getBody().get("status").asText());
        UUID intentId = UUID.fromString(intentRes.getBody().get("intentId").asText());

        String outboxStatusBefore = jdbc.queryForObject(
                "SELECT status FROM outbox WHERE aggregate_id = ?", String.class, intentId);
        assertEquals("PENDING", outboxStatusBefore);

        deliverAvailabilityService.deliverBatch();

        ResponseEntity<JsonNode> availStatusRes = rest.exchange(
                "/api/v1/drivers/" + driverId + "/availability",
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(driverToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, availStatusRes.getStatusCode());
        assertEquals("APPLIED", availStatusRes.getBody().get("status").asText());
        assertTrue(availStatusRes.getBody().get("connected").asBoolean());
        assertTrue(availStatusRes.getBody().get("available").asBoolean());
        assertNotNull(FAKE_M4.state(driverId));

        // 7. HU-09, M5 Dispatch Info y Contratos T7 (/api/v1/conductores/{id}/...)
        ResponseEntity<JsonNode> eligibilityRes = rest.exchange(
                "/api/v1/integration/drivers/" + driverId + "/eligibility",
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(eligibilityScopeToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, eligibilityRes.getStatusCode());
        assertTrue(eligibilityRes.getBody().get("eligible").asBoolean());
        assertTrue(eligibilityRes.getBody().get("reasons").isEmpty());

        ResponseEntity<JsonNode> dispatchRes = rest.postForEntity(
                "/api/v1/integration/drivers/dispatch-info",
                jsonEntity(Map.of("conductor_id", driverId), eligibilityScopeToken),
                JsonNode.class);
        assertEquals(HttpStatus.OK, dispatchRes.getStatusCode());
        assertTrue(dispatchRes.getBody().get("habilitado").asBoolean());
        assertTrue(dispatchRes.getBody().get("disponible").asBoolean());
        assertEquals(vehicleId.toString(), dispatchRes.getBody().get("vehiculo").get("vehiculo_id").asText());

        ResponseEntity<JsonNode> m4EstadoRes = rest.exchange(
                "/api/v1/conductores/" + driverId + "/estado",
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(m4ServiceToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, m4EstadoRes.getStatusCode());
        assertEquals("DISPONIBLE", m4EstadoRes.getBody().get("estado").asText());
        assertEquals(vehicleId.toString(), m4EstadoRes.getBody().get("id_vehiculo_activo").asText());

        ResponseEntity<JsonNode> m4VehiculoRes = rest.exchange(
                "/api/v1/conductores/" + driverId + "/vehiculos/" + vehicleId,
                HttpMethod.GET,
                new HttpEntity<>(bearerHeaders(m4ServiceToken)),
                JsonNode.class);
        assertEquals(HttpStatus.OK, m4VehiculoRes.getStatusCode());
        assertEquals("APROBADA", m4VehiculoRes.getBody().get("habilitacion").asText());
        assertEquals(2, m4VehiculoRes.getBody().get("documentos").size());
    }

    private String submitAndApproveVehicleDocument(
            UUID driverId,
            UUID vehicleId,
            String documentType,
            String docNumber,
            String issuedAt,
            String validUntil,
            String driverToken,
            String operatorToken) {
        ResponseEntity<JsonNode> submitRes = rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/vehicles/" + vehicleId + "/documents",
                jsonEntity(Map.of(
                        "documentType", documentType,
                        "documentNumber", docNumber,
                        "issuingEntity", "Entidad E2E",
                        "issuedAt", issuedAt,
                        "validUntil", validUntil,
                        "storageReference", "https://files.example.test/" + docNumber + ".pdf"), driverToken),
                JsonNode.class);
        assertEquals(HttpStatus.CREATED, submitRes.getStatusCode());
        UUID docId = UUID.fromString(submitRes.getBody().get("id").asText());
        String etagAfterSubmit = "\"" + submitRes.getBody().get("driverVersion").asLong() + "\"";

        ResponseEntity<JsonNode> reviewRes = reviewDocument(
                driverId, docId, etagAfterSubmit, UUID.randomUUID().toString(), operatorToken);
        assertEquals(HttpStatus.OK, reviewRes.getStatusCode());
        return requireQuotedEtag(reviewRes.getHeaders(), reviewRes.getBody().get("driverVersion").asLong());
    }

    private ResponseEntity<JsonNode> reviewDocument(
            UUID driverId,
            UUID documentId,
            String ifMatch,
            String idempotencyKey,
            String operatorToken) {
        HttpHeaders headers = bearerHeaders(operatorToken);
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set(HttpHeaders.IF_MATCH, ifMatch);
        headers.set("Idempotency-Key", idempotencyKey);
        return rest.postForEntity(
                "/api/v1/drivers/" + driverId + "/documents/" + documentId + "/reviews",
                new HttpEntity<>(Map.of("decision", "APPROVED", "reason", "Aprobado en flujo E2E"), headers),
                JsonNode.class);
    }

    private String decideQualification(String path, String ifMatch, String reason, String operatorToken) {
        HttpHeaders headers = bearerHeaders(operatorToken);
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set(HttpHeaders.IF_MATCH, ifMatch);
        headers.set("Idempotency-Key", UUID.randomUUID().toString());
        ResponseEntity<JsonNode> res = rest.postForEntity(
                path,
                new HttpEntity<>(Map.of("status", "APPROVED", "reason", reason), headers),
                JsonNode.class);
        assertEquals(HttpStatus.OK, res.getStatusCode());
        assertEquals("APPROVED", res.getBody().get("newStatus").asText());
        return requireQuotedEtag(res.getHeaders(), res.getBody().get("driverVersion").asLong());
    }

    private static String requireQuotedEtag(HttpHeaders headers, long fallbackVersion) {
        String etag = headers.getETag();
        if (etag != null && !etag.isBlank()) {
            return etag.startsWith("\"") ? etag : "\"" + etag + "\"";
        }
        return "\"" + fallbackVersion + "\"";
    }

    private static HttpHeaders bearerHeaders(String token) {
        HttpHeaders headers = new HttpHeaders();
        if (token != null) {
            headers.setBearerAuth(token);
        }
        return headers;
    }

    private static HttpEntity<Object> jsonEntity(Object body, String token) {
        HttpHeaders headers = bearerHeaders(token);
        headers.setContentType(MediaType.APPLICATION_JSON);
        return new HttpEntity<>(body, headers);
    }

    private static String signJwt(String subject, String scope, String role) throws Exception {
        var claims = new JWTClaimsSet.Builder()
                .issuer(ISSUER)
                .subject(subject)
                .audience(AUDIENCE)
                .issueTime(Date.from(Instant.now()))
                .expirationTime(Date.from(Instant.now().plusSeconds(600)))
                .claim("scope", scope)
                .claim("typ", "Bearer")
                .claim("realm_access", Map.of("roles", role.isBlank() ? List.of() : List.of(role)))
                .build();
        var jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(RSA_KEY.getKeyID()).build(), claims);
        jwt.sign(new RSASSASigner(RSA_KEY));
        return jwt.serialize();
    }

    private static final class StubM4Server {
        private final HttpServer server;
        private final ObjectMapper json = new ObjectMapper();
        private final Map<String, JsonNode> states = new ConcurrentHashMap<>();

        private StubM4Server(HttpServer server) {
            this.server = server;
        }

        static StubM4Server start() throws IOException {
            StubM4Server stub = new StubM4Server(HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0));
            stub.server.createContext("/api/v1/conductores/", stub::handle);
            stub.server.start();
            return stub;
        }

        String baseUrl() {
            return "http://127.0.0.1:" + server.getAddress().getPort();
        }

        void reset() {
            states.clear();
        }

        void stop() {
            server.stop(0);
        }

        JsonNode state(UUID driverId) {
            return states.get(driverId.toString());
        }

        private void handle(HttpExchange exchange) throws IOException {
            String[] parts = exchange.getRequestURI().getPath().split("/");
            JsonNode body = json.readTree(exchange.getRequestBody().readAllBytes());
            int status = 404;
            String response = "{\"status\":404}";
            if ("PUT".equals(exchange.getRequestMethod()) && parts.length == 6 && "estado-operativo".equals(parts[5])) {
                String driverId = parts[4];
                boolean alreadyExists = states.containsKey(driverId);
                var saved = json.createObjectNode()
                        .put("conductor_id", driverId)
                        .put("event_id", body.path("event_id").asText(""))
                        .put("connected", body.path("connected").asBoolean())
                        .put("available", body.path("available").asBoolean());
                states.put(driverId, saved);
                status = alreadyExists ? 200 : 201;
                response = saved.toString();
            }
            byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        }
    }
}
