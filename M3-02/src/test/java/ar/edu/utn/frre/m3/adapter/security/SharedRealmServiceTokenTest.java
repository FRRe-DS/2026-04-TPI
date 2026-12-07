package ar.edu.utn.frre.m3.adapter.security;
import ar.edu.utn.frre.m3.adapter.persistence.entity.DriverJpaEntity;
import ar.edu.utn.frre.m3.adapter.persistence.repository.SpringDataDriverRepository;
import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.*;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Service tokens of the shared ds-2026-realm (client_credentials of grupo-XX) carry no "aud" claim and expose
 * their realm roles in the top-level "roles" claim. With OIDC_AUDIENCE empty M3 must accept them (M5 = grupo-13,
 * role solicitud-be) while still enforcing issuer, signature, expiry and the service role.
 */
@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:m3_shared_realm;MODE=PostgreSQL;DB_CLOSE_DELAY=-1"})
@AutoConfigureMockMvc @ActiveProfiles({"test","production"}) @Transactional
class SharedRealmServiceTokenTest {
    static final RSAKey KEY; static final HttpServer JWKS; static final String ISSUER="http://localhost:8080/realms/ds-2026-realm";
    /** Same realm reached from inside Docker without KC_HOSTNAME: Keycloak signs with this "iss" instead. */
    static final String DOCKER_ISSUER="http://keycloak:8080/realms/ds-2026-realm/";
    static {
        try {
            KEY=new RSAKeyGenerator(2048).keyID("realm-2026-key").generate();
            JWKS=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
            JWKS.createContext("/jwks",exchange->{
                byte[] body=new JWKSet(KEY.toPublicJWK()).toString().getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type","application/json");exchange.sendResponseHeaders(200,body.length);exchange.getResponseBody().write(body);exchange.close();
            });JWKS.start();
        } catch(Exception ex) { throw new ExceptionInInitializerError(ex); }
    }
    @DynamicPropertySource static void properties(DynamicPropertyRegistry r) {
        r.add("OIDC_ISSUER",()->ISSUER+", http://keycloak:8080/realms/ds-2026-realm");r.add("OIDC_JWKS_URI",()->"http://127.0.0.1:"+JWKS.getAddress().getPort()+"/jwks");r.add("OIDC_AUDIENCE",()->"");
    }
    @AfterAll static void stop() { JWKS.stop(0); }
    @Autowired MockMvc mvc;
    @Autowired SpringDataDriverRepository drivers;
    UUID driver;
    @BeforeEach void seed() {
        driver=UUID.randomUUID();
        drivers.saveAndFlush(new DriverJpaEntity(driver,"owner","Shared realm test","APPROVED",1L,Instant.now(),Instant.now()));
    }
    /** Same shape as a real grupo-XX token of ds-2026-realm: no "aud", roles in the top-level "roles" claim. */
    String serviceToken(String issuer,String role,RSAKey key) throws Exception {
        var claims=new JWTClaimsSet.Builder().issuer(issuer).subject(UUID.randomUUID().toString()).issueTime(Date.from(Instant.now()))
            .expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("typ","Bearer").claim("azp","grupo-13")
            .claim("scope","conductores:write conductores:read").claim("roles",List.of(role,role)).build();
        var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(KEY.getKeyID()).build(),claims);jwt.sign(new RSASSASigner(key));return jwt.serialize();
    }
    String m5() throws Exception { return serviceToken(ISSUER,"solicitud-be",KEY); }

    @Test void m5TokenWithoutAudienceReadsExistingDriverState() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+m5()))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id_conductor").value(driver.toString()));
    }
    @Test void m5TokenWithoutAudienceGetsNotFoundForUnknownDriver() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+UUID.randomUUID()+"/estado").header("Authorization","Bearer "+m5()))
            .andExpect(status().isNotFound()).andExpect(jsonPath("$.codigo").value("NO_ENCONTRADO"));
    }
    @Test void otherIssuerOrForgedSignatureIsStillUnauthorized() throws Exception {
        String estado="/api/v1/conductores/"+driver+"/estado";
        mvc.perform(get(estado).header("Authorization","Bearer "+serviceToken("http://localhost:8080/realms/ds-2025-realm","solicitud-be",KEY)))
            .andExpect(status().isUnauthorized());
        mvc.perform(get(estado).header("Authorization","Bearer "+serviceToken(ISSUER,"solicitud-be",new RSAKeyGenerator(2048).generate())))
            .andExpect(status().isUnauthorized());
    }
    @Test void moduleWithoutServiceReadRoleIsForbidden() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+serviceToken(ISSUER,"clientes-be",KEY)))
            .andExpect(status().isForbidden());
    }
    @Test void anyConfiguredIssuerIsAcceptedSoDockerAndHostTokensBothWork() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado").header("Authorization","Bearer "+serviceToken(DOCKER_ISSUER,"solicitud-be",KEY)))
            .andExpect(status().isOk()).andExpect(jsonPath("$.id_conductor").value(driver.toString()));
    }
    @Test void unauthorizedExplainsTheIssuerMismatch() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado")
                .header("Authorization","Bearer "+serviceToken("http://localhost:8080/realms/ds-2025-realm","solicitud-be",KEY)))
            .andExpect(status().isUnauthorized())
            .andExpect(content().contentTypeCompatibleWith("application/problem+json"))
            .andExpect(jsonPath("$.codigo").value("NO_AUTENTICADO"))
            .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("http://localhost:8080/realms/ds-2025-realm")))
            .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("OIDC_ISSUER")))
            .andExpect(header().string("WWW-Authenticate",org.hamcrest.Matchers.containsString("ds-2025-realm")));
    }
    @Test void unauthorizedExplainsMissingBearerHeader() throws Exception {
        mvc.perform(get("/api/v1/conductores/"+driver+"/estado"))
            .andExpect(status().isUnauthorized())
            .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("Authorization: Bearer")));
    }
}
