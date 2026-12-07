package ar.edu.utn.frre.m3.adapter.web;

import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class DocumentInputValidatorTest {
    @Test void documentNumbersNeedDigitsAndOnlyAcceptedCharacters() {
        assertTrue(DocumentInputValidator.validNumber("B.1 12345678"));
        assertTrue(DocumentInputValidator.validNumber("PÓL-123/2026"));
        assertFalse(DocumentInputValidator.validNumber("sin numeros"));
        assertFalse(DocumentInputValidator.validNumber("!!!123"));
        assertFalse(DocumentInputValidator.validNumber("12"));
    }

    @Test void optionalIssuerMustContainLettersWhenPresent() {
        assertTrue(DocumentInputValidator.validIssuer(""));
        assertTrue(DocumentInputValidator.validIssuer("La Segunda S.A."));
        assertFalse(DocumentInputValidator.validIssuer("123"));
        assertFalse(DocumentInputValidator.validIssuer("!!!"));
    }

    @Test void issueDateCannotBeFutureAndExpiryMustFollowIssueDate() {
        LocalDate today = LocalDate.of(2026, 12, 2);
        assertTrue(DocumentInputValidator.validIssueDate(today, today));
        assertFalse(DocumentInputValidator.validIssueDate(today.plusDays(1), today));
        assertFalse(DocumentInputValidator.validPeriod(today, today));
        assertFalse(DocumentInputValidator.validPeriod(today, today.minusDays(1)));
        // Un documento vencido puede guardarse, pero no sirve para habilitar al conductor.
        assertTrue(DocumentInputValidator.validPeriod(today.minusYears(2), today.minusYears(1)));
    }
}
