package ar.edu.utn.frre.m3.adapter.integration;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Asks another module whether it is up by calling its health URL (any 2xx answer counts as up).
 * Used only by the landing page module portal, so every failure (timeout, connection refused,
 * invalid URL) simply reports "not up" instead of raising an error.
 */
@Component
public class ModuleHealthClient {

    private final HttpClient http;
    private final Duration timeout;

    public ModuleHealthClient(@Value("${app.modules.check-timeout-ms:800}") long timeoutMs) {
        this.timeout = Duration.ofMillis(timeoutMs);
        this.http = HttpClient.newBuilder()
                .connectTimeout(timeout)
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
    }

    /** True when the URL answers 2xx within the timeout; false for any other outcome. */
    public CompletableFuture<Boolean> isUp(String url) {
        if (!isAbsoluteHttpUrl(url)) return CompletableFuture.completedFuture(false);
        HttpRequest request = HttpRequest.newBuilder(URI.create(url)).timeout(timeout).GET().build();
        return http.sendAsync(request, HttpResponse.BodyHandlers.discarding())
                .thenApply(response -> response.statusCode() >= 200 && response.statusCode() < 300)
                .exceptionally(error -> false)
                .completeOnTimeout(false, timeout.toMillis() + 200, TimeUnit.MILLISECONDS);
    }

    /** Only absolute http(s) URLs are checked or offered as links; anything else counts as "not configured". */
    public static boolean isAbsoluteHttpUrl(String url) {
        if (url == null || url.isBlank()) return false;
        try {
            URI uri = URI.create(url.trim());
            return ("http".equalsIgnoreCase(uri.getScheme()) || "https".equalsIgnoreCase(uri.getScheme()))
                    && uri.getHost() != null;
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }
}
