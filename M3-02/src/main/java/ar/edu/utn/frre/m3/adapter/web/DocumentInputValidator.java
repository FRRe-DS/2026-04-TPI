package ar.edu.utn.frre.m3.adapter.web;

import java.time.LocalDate;

/** Controles de los formularios de licencia, seguro y cédula. */
final class DocumentInputValidator {
    private DocumentInputValidator() {}

    static boolean validNumber(String value) {
        if (value == null || value.length() > 80) return false;
        String number = value.trim();
        // Exige al menos un dígito y permite letras, números y los separadores indicados.
        return number.matches("(?U)(?=.*[0-9])[\\p{L}\\p{N} ./_-]{3,80}");
    }

    static boolean validIssuer(String value) {
        if (value == null || value.isBlank()) return true; // La entidad es opcional.
        if (value.length() > 100) return false;
        String issuer = value.trim();
        return issuer.matches("(?U)(?=.*\\p{L})[\\p{L}\\p{N} .,'&/-]{2,100}");
    }

    static boolean validIssueDate(LocalDate issuedAt, LocalDate today) {
        // La emisión puede ser hoy o una fecha anterior.
        return issuedAt != null && !issuedAt.isAfter(today);
    }

    static boolean validPeriod(LocalDate issuedAt, LocalDate validUntil) {
        return issuedAt != null && validUntil != null && validUntil.isAfter(issuedAt);
    }
}
