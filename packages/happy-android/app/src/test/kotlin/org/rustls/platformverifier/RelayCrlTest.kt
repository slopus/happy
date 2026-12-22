package org.rustls.platformverifier

import org.junit.Assert.*
import org.junit.Test
import java.security.cert.*
import java.util.Date

class RelayCrlTest {
    private val factory = CertificateFactory.getInstance("X.509")
    private fun fixture(name: String) = requireNotNull(javaClass.getResourceAsStream("/relay-crl/$name.pem"))
    private fun cert(name: String) = fixture(name).use { factory.generateCertificate(it) as X509Certificate }
    private fun list(name: String) = fixture("$name.crl").use { factory.generateCRL(it) as X509CRL }
    private val now = Date(list("revoked").thisUpdate.time + 60_000)

    private fun validate(crl: X509CRL, date: Date = now) {
        val validator = CertPathValidator.getInstance("PKIX")
        val checker = validator.revocationChecker as PKIXRevocationChecker
        val parameters = PKIXParameters(setOf(TrustAnchor(cert("ca"), null)))
        parameters.date = date
        val leaf = cert("leaf")
        var fetched = false
        RelayCrl.configure(leaf, parameters, checker) {
            assertEquals("https://ye1.c.lencr.org/1.crl", it)
            fetched = true
            crl
        }
        assertTrue(fetched)
        assertFalse(PKIXRevocationChecker.Option.SOFT_FAIL in checker.options)
        parameters.certPathCheckers = listOf(checker)
        parameters.isRevocationEnabled = false
        validator.validate(factory.generateCertPath(listOf(leaf)), parameters)
    }

    @Test fun goodList() = validate(list("good"))

    @Test fun revokedLeafIsRejected() {
        val error = assertThrows(CertPathValidatorException::class.java) { validate(list("revoked")) }
        assertEquals(CertPathValidatorException.BasicReason.REVOKED, error.reason)
    }

    @Test fun malformedAndExpiredListsFailClosed() {
        assertThrows(CRLException::class.java) { RelayCrl.parse(byteArrayOf(1, 2, 3).inputStream()) }
        val good = list("good")
        assertThrows(IllegalArgumentException::class.java) { validate(good, good.nextUpdate) }
    }

    @Test fun tamperedSignatureFailsClosed() {
        val der = list("good").encoded
        der[der.lastIndex] = (der.last().toInt() xor 1).toByte()
        val forged = RelayCrl.parse(der.inputStream())
        assertThrows(CertPathValidatorException::class.java) { validate(forged) }
    }

    @Test fun onlyIssuerListUrlsCanBeFetched() {
        assertEquals("https://c.pki.goog/we1/list.crl", RelayCrl.httpsLocation("http://c.pki.goog/we1/list.crl"))
        assertNull(RelayCrl.httpsLocation("http://example.com/1.crl"))
        assertNull(RelayCrl.httpsLocation("http://c.pki.goog.evil.invalid/we1/list.crl"))
        assertNull(RelayCrl.httpsLocation("http://ye1.c.lencr.org/1.crl?redirect=1"))
    }
}
