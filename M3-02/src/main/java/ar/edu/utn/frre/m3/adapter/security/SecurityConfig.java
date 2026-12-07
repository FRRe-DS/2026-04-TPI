package ar.edu.utn.frre.m3.adapter.security;
import ar.edu.utn.frre.m3.application.usecase.DriverAccessService;
import ar.edu.utn.frre.m3.application.port.out.CurrentPrincipalPort;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnMissingBean;
import org.springframework.core.annotation.Order;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.oauth2.core.*;
import org.springframework.security.oauth2.core.oidc.user.*;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.web.*;
import org.springframework.security.oauth2.client.oidc.web.logout.OidcClientInitiatedLogoutSuccessHandler;
import org.springframework.security.oauth2.server.resource.authentication.*;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
@Configuration
@EnableWebSecurity
public class SecurityConfig {
    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(SecurityConfig.class);
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON=new com.fasterxml.jackson.databind.ObjectMapper();
    @Value("${app.security.issuer:${OIDC_ISSUER:}}") private String issuer;
    @Value("${app.security.jwks-uri:${OIDC_JWKS_URI:}}") private String jwks;
    @Value("${app.security.audience:${OIDC_AUDIENCE:}}") private String audience;
    @Value("${OIDC_WEB_CLIENT_ID:m3-web-client}") private String webClient;
    @Value("${app.security.end-session-uri}") private String endSessionUri;
    @Bean @ConditionalOnMissingBean(JwtDecoder.class)
    public JwtDecoder jwtDecoder(DevelopmentMode mode) {
        if(issuer.isBlank() || jwks.isBlank()) {
            if(mode.enabled()) return token->{throw new BadJwtException("M1 JWT no está configurado en este entorno local.");};
            throw new IllegalStateException("Configurar OIDC_ISSUER y OIDC_JWKS_URI para autenticar tokens de M1.");
        }
        NimbusJwtDecoder decoder=NimbusJwtDecoder.withJwkSetUri(jwks).build();
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(new JwtTimestampValidator(),issuerValidator(issuer),jwt->{
            // The shared ds-2026-realm issues service tokens (grupo-XX) without an "aud" claim, so an empty
            // OIDC_AUDIENCE disables the audience check. Signature, issuer, expiry and subject are still validated,
            // and each endpoint still requires a role. Without "aud", getAudience() is null: 401 instead of 500.
            if(!audience.isBlank() && (jwt.getAudience()==null || !jwt.getAudience().contains(audience)))
                return invalid("El token no incluye la audiencia '"+audience+"' (OIDC_AUDIENCE). Recibido aud="+jwt.getAudience()+".");
            if(jwt.getSubject()==null || jwt.getSubject().isBlank()) return invalid("El token no tiene claim 'sub'.");
            if(jwt.getExpiresAt()==null) return invalid("El token no tiene claim 'exp'.");
            if("ID".equalsIgnoreCase(jwt.getClaimAsString("typ"))) return invalid("Se envió un ID token; usar el access token.");
            return OAuth2TokenValidatorResult.success();
        }));return decoder;
    }
    /**
     * OIDC_ISSUER admite varios valores separados por coma. El mismo realm emite un "iss" distinto según la URL con
     * la que se pidió el token (http://localhost:8080 desde el host, http://keycloak:8080 dentro de Docker) cuando
     * Keycloak no fija KC_HOSTNAME. La firma se sigue verificando contra el único JWKS configurado.
     */
    static OAuth2TokenValidator<Jwt> issuerValidator(String issuers) {
        Set<String> accepted=DriverAuthorizationFilter.csv(issuers).stream().map(SecurityConfig::trimSlash).collect(java.util.stream.Collectors.toUnmodifiableSet());
        return jwt->{
            String iss=jwt.getClaimAsString("iss");
            return iss!=null && accepted.contains(trimSlash(iss))?OAuth2TokenValidatorResult.success()
                : invalid("El issuer del token ('"+iss+"') no coincide con OIDC_ISSUER "+accepted+" configurado en M3.");
        };
    }
    private static String trimSlash(String value) { return value.trim().replaceAll("/+$",""); }
    private static OAuth2TokenValidatorResult invalid(String description) {
        return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token",description,null));
    }
    private Collection<GrantedAuthority> authorities(Map<String,Object> claims,String clientId) {
        Set<GrantedAuthority> result=new HashSet<>();
        Object scope=claims.get("scope");if(scope instanceof String text) for(String s:text.split(" ")) if(!s.isBlank())result.add(new SimpleGrantedAuthority("SCOPE_"+s));
        addRoles(result,claims.get("roles"));
        addRoles(result,claims.get("realm_access"));
        if(claims.get("resource_access") instanceof Map<?,?> resources) addRoles(result,resources.get(clientId));
        return result;
    }
    private void addRoles(Set<GrantedAuthority> result,Object value) {
        if(value instanceof Map<?,?> map) {
            addRoles(result,map.get("roles"));
        } else if(value instanceof Collection<?> roles) {
            for(Object role:roles) addRoles(result,role);
        } else if(value instanceof String role && !role.isBlank()) {
            result.add(new SimpleGrantedAuthority("ROLE_"+role.replaceFirst("^ROLE_", "").toUpperCase(Locale.ROOT)));
        }
    }
    @Bean @Order(1)
    public SecurityFilterChain api(HttpSecurity http,DevelopmentMode mode,JwtDecoder decoder,DriverAccessService access,CurrentPrincipalPort principal,
            @org.springframework.beans.factory.annotation.Value("${m3.security.service-read-roles:"+DriverAuthorizationFilter.DEFAULT_SERVICE_READ_ROLES+"}") String serviceReadRoles,
            @org.springframework.beans.factory.annotation.Value("${m3.security.m5-offer-roles:"+DriverAuthorizationFilter.DEFAULT_M5_OFFER_ROLES+"}") String m5OfferRoles) throws Exception {
        JwtAuthenticationConverter converter=new JwtAuthenticationConverter();converter.setJwtGrantedAuthoritiesConverter(jwt->authorities(jwt.getClaims(),audience));
        // CSRF desactivado sólo en /api/**: la API es STATELESS y se autentica con Bearer JWT
        // (oauth2ResourceServer), sin cookies de sesión, así que no hay credencial que el navegador
        // envíe sola. La cadena web (/ui, Order 2) usa sesión y mantiene CSRF activo.
        http.securityMatcher("/api/**").csrf(AbstractHttpConfigurer::disable)
            .sessionManagement(s->s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .authorizeHttpRequests(a->{if(mode.enabled())a.anyRequest().permitAll();else a
                    .requestMatchers(HttpMethod.POST,"/api/v1/integration/m5/offers")
                    .hasAnyAuthority(grantedAuthorities("SCOPE_m5:offers:write,"+m5OfferRoles))
                    .requestMatchers(HttpMethod.POST,"/api/v1/integration/m6/trips/completed")
                    .hasAuthority("SCOPE_m6:trip:completed:write").anyRequest().authenticated();})
            .oauth2ResourceServer(o->o.authenticationEntryPoint(this::unauthorized).jwt(j->j.decoder(decoder).jwtAuthenticationConverter(converter)))
            .exceptionHandling(e->e.authenticationEntryPoint(this::unauthorized).accessDeniedHandler((r,s,x)->writeProblem(s,403,null)))
            .addFilterAfter(new DriverAuthorizationFilter(access,principal,mode,serviceReadRoles,m5OfferRoles),AuthorizationFilter.class);
        return http.build();
    }
    @Bean @Order(2)
    public SecurityFilterChain web(HttpSecurity http,DevelopmentMode mode,ClientRegistrationRepository registrations,
            DriverAccessService access,CurrentPrincipalPort principal, DemoAccessAuthenticationFilter demoAccess,
            RoleNavigation navigation) throws Exception {
        http.authorizeHttpRequests(a->{
            a.requestMatchers("/","/ingresar","/health/**","/actuator/health/**","/css/**","/js/**","/images/**","/vendor/**","/login/**","/oauth2/**","/demo/access","/demo/operator","/error").permitAll();
            if(mode.enabled()) a.anyRequest().permitAll();
            else a.requestMatchers("/ui/operator/**").hasAnyRole("OPERATOR","OPERADOR","ADMIN","ADMINISTRADOR")
                .requestMatchers("/ui/register/**","/ui/vehicles/**","/ui/documents/**","/ui/qualification/**","/ui/availability/**","/ui/location/**","/ui/m4-demo/**","/ui/customer-ratings/**","/ui/drivers/**","/ui/offers/**","/ui/trip/**").hasAnyRole("DRIVER","CONDUCTOR")
                .requestMatchers("/ui/**","/").authenticated().anyRequest().denyAll();
        });
        http.exceptionHandling(e -> e.defaultAuthenticationEntryPointFor(
                new org.springframework.security.web.authentication.HttpStatusEntryPoint(org.springframework.http.HttpStatus.UNAUTHORIZED),
                new org.springframework.security.web.util.matcher.AntPathRequestMatcher("/ui/m4-demo/**"))
                .defaultAuthenticationEntryPointFor(
                        new org.springframework.security.web.authentication.LoginUrlAuthenticationEntryPoint("/oauth2/authorization/keycloak"),
                        org.springframework.security.web.util.matcher.AnyRequestMatcher.INSTANCE));
        if(!mode.enabled()) {
            var resolver=new DefaultOAuth2AuthorizationRequestResolver(registrations,"/oauth2/authorization");
            resolver.setAuthorizationRequestCustomizer(builder->{OAuth2AuthorizationRequestCustomizers.withPkce().accept(builder);});
            var oidc=new OidcUserService();
            http.oauth2Login(o->o.authorizationEndpoint(e->e.authorizationRequestResolver(resolver)).userInfoEndpoint(e->e.oidcUserService(req->{
                OidcUser user=oidc.loadUser(req);var roles=new HashSet<GrantedAuthority>(user.getAuthorities());roles.addAll(authorities(user.getIdToken().getClaims(),webClient));
                return new DefaultOidcUser(roles,user.getIdToken(),user.getUserInfo(),"sub");
            })).successHandler((request,response,authentication)->response.sendRedirect(navigation.landingPath(authentication))));
            org.springframework.security.web.authentication.logout.LogoutSuccessHandler logout=(request,response,authentication)->{
                if(authentication!=null && authentication.getPrincipal() instanceof OidcUser oidcUser) {
                    String requestUrl=org.springframework.security.web.util.UrlUtils.buildFullRequestUrl(request);
                    String redirectUri=org.springframework.web.util.UriComponentsBuilder.fromUriString(requestUrl)
                            .replacePath(request.getContextPath()+"/").replaceQuery(null).fragment(null).build().toUriString();
                    String target=org.springframework.web.util.UriComponentsBuilder.fromUriString(endSessionUri)
                            .queryParam("id_token_hint",oidcUser.getIdToken().getTokenValue())
                            .queryParam("client_id",webClient)
                            .queryParam("post_logout_redirect_uri",redirectUri)
                            .build().encode(java.nio.charset.StandardCharsets.UTF_8).toUriString();
                    response.sendRedirect(target);
                } else response.sendRedirect("/");
            };
            http.logout(l->l.logoutSuccessHandler(logout).invalidateHttpSession(true).deleteCookies("JSESSIONID"));
        }
        else http.logout(l->l.logoutSuccessUrl("/ui").invalidateHttpSession(true).deleteCookies("JSESSIONID"));
        http.headers(h->h.contentSecurityPolicy(c->c.policyDirectives("default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; frame-ancestors 'none';")))
            .addFilterBefore(demoAccess,AuthorizationFilter.class)
            .addFilterAfter(new DriverAuthorizationFilter(access,principal,mode),AuthorizationFilter.class);
        return http.build();
    }
    /** "SCOPE_x" queda igual; un rol "solicitud-be" se convierte en la autoridad "ROLE_SOLICITUD-BE" que arma authorities(). */
    static String[] grantedAuthorities(String csv) {
        return DriverAuthorizationFilter.csv(csv).stream()
                .map(a->a.startsWith("SCOPE_")?a:"ROLE_"+a.replaceFirst("^ROLE_","").toUpperCase(Locale.ROOT))
                .toArray(String[]::new);
    }
    /**
     * 401 con el motivo concreto (issuer distinto, firma, vencido, JWKS inaccesible, falta el header) en el
     * header WWW-Authenticate (RFC 6750), en "detail" del problem+json y en el log, para que otro módulo que
     * integra pueda corregir su token o la configuración del contenedor sin adivinar.
     */
    private void unauthorized(jakarta.servlet.http.HttpServletRequest request,jakarta.servlet.http.HttpServletResponse response,
            org.springframework.security.core.AuthenticationException ex) throws java.io.IOException {
        String header=request.getHeader("Authorization");
        String reason;
        if(header==null || !header.regionMatches(true,0,"Bearer ",0,7)) reason="Falta el header Authorization: Bearer <access_token>.";
        else reason=describe(ex);
        LOG.warn("401 en {} {}: {}",request.getMethod(),request.getRequestURI(),reason);
        response.setHeader("WWW-Authenticate","Bearer error=\"invalid_token\", error_description=\""+reason.replace("\"","'")+"\"");
        writeProblem(response,401,reason);
    }
    static String describe(org.springframework.security.core.AuthenticationException ex) {
        Throwable cause=ex;String message=ex.getMessage();
        while(cause!=null) {
            if(cause instanceof JwtValidationException invalid && !invalid.getErrors().isEmpty())
                return invalid.getErrors().stream().map(OAuth2Error::getDescription).distinct().collect(java.util.stream.Collectors.joining(" "));
            if(cause instanceof JwtException && cause.getMessage()!=null) message=cause.getMessage();
            cause=cause.getCause();
        }
        if(message==null) return "Token ausente o inválido.";
        if(message.contains("Couldn't retrieve remote JWK set") || message.contains("JWK"))
            return "M3 no pudo validar la firma contra OIDC_JWKS_URI (JWKS inaccesible o sin la clave 'kid' del token): "+message;
        if(message.contains("Signed JWT rejected")) return "La firma del token no corresponde a las claves de OIDC_JWKS_URI: "+message;
        return message;
    }
    private void writeProblem(jakarta.servlet.http.HttpServletResponse response,int status,String detail) throws java.io.IOException {
        response.setStatus(status);response.setContentType("application/problem+json");
        // codigo y mensaje: esquema Error del contrato M3 2.0.0 (NO_AUTENTICADO / ACCESO_PROHIBIDO).
        String codigo=status==401?"NO_AUTENTICADO":"ACCESO_PROHIBIDO";
        String mensaje=status==401?"Token ausente o inválido.":"No tenés permiso para esta operación.";
        response.setCharacterEncoding("UTF-8");
        var body=new LinkedHashMap<String,Object>();
        body.put("type","about:blank");body.put("status",status);body.put("title",status==401?"Unauthorized":"Forbidden");
        if(detail!=null) body.put("detail",detail);
        body.put("codigo",codigo);body.put("mensaje",mensaje);
        response.getWriter().write(JSON.writeValueAsString(body));
    }
}
