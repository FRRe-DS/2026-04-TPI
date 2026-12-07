package ar.edu.utn.frre.m3.config;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.info.Info;
import io.swagger.v3.oas.models.servers.Server;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.util.List;

@Configuration
public class OpenApiConfig {

    @Bean
    public OpenAPI customOpenAPI() {
        return new OpenAPI()
                .info(new Info()
                        .title("M3 — Conductores y Vehículos")
                        .version("3.0.1")
                        .description("M3: adaptación a la propuesta 3.0.1 del PR 22, commit f8b73fb. Pendiente de aprobación al adoptarla."))
                .servers(List.of(
                        new Server().url("http://localhost:3003").description("Local Development Server")
                ));
    }
}
