package ar.edu.utn.frre.m3.adapter.web;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import static org.junit.jupiter.api.Assertions.assertEquals;

class UiNavigationSessionUserTest {

    private static final List<SimpleGrantedAuthority> OPERATOR = List.of(new SimpleGrantedAuthority("ROLE_OPERATOR"));

    @Test void prefersTheM1UsernameOverTheSubject() {
        var token = new OidcIdToken("token", Instant.now(), Instant.now().plusSeconds(60),
                Map.of("sub", "c899fd5d-ae10-4e02-b31f-61dfa4c43c49", "preferred_username", "m3-operator"));
        var auth = new OAuth2AuthenticationToken(new DefaultOidcUser(OPERATOR, token), OPERATOR, "keycloak");
        assertEquals("m3-operator", UiNavigationModelAdvice.sessionUser(auth));
    }

    @Test void hidesAnOpaqueUuidSubjectButKeepsReadableNames() {
        assertEquals("", UiNavigationModelAdvice.sessionUser(UsernamePasswordAuthenticationToken.authenticated(
                "c899fd5d-ae10-4e02-b31f-61dfa4c43c49", null, OPERATOR)));
        assertEquals("operator-only", UiNavigationModelAdvice.sessionUser(UsernamePasswordAuthenticationToken.authenticated(
                "operator-only", null, OPERATOR)));
        assertEquals("", UiNavigationModelAdvice.sessionUser(null));
    }
}
