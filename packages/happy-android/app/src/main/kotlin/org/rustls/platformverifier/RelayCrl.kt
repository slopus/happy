package org.rustls.platformverifier

import okhttp3.OkHttpClient
import okhttp3.Request
import org.bouncycastle.asn1.ASN1OctetString
import org.bouncycastle.asn1.x509.AccessDescription
import org.bouncycastle.asn1.x509.AuthorityInformationAccess
import org.bouncycastle.asn1.x509.CRLDistPoint
import org.bouncycastle.asn1.x509.DistributionPointName
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.GeneralName
import org.bouncycastle.asn1.x509.GeneralNames
import java.io.InputStream
import java.security.cert.CertStore
import java.security.cert.CertificateFactory
import java.security.cert.CollectionCertStoreParameters
import java.security.cert.PKIXParameters
import java.security.cert.PKIXRevocationChecker
import java.security.cert.X509CRL
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit

/** Google Trust Services and Let's Encrypt relay certificates advertise partitioned CRLs without an OCSP URI.
 * Fetch the same signed list over HTTPS. Never follow an arbitrary URI from a certificate. */
internal object RelayCrl {
    private val crlLocation = Regex("""https?://(c\.pki\.goog/[A-Za-z0-9_-]+/[A-Za-z0-9_-]+\.crl|[a-z0-9]+\.c\.lencr\.org/[0-9]+\.crl)""")
    private val client by lazy {
        OkHttpClient.Builder().followRedirects(false).callTimeout(4, TimeUnit.SECONDS).build()
    }

    fun distribution(leaf: X509Certificate): String? {
        fun extension(oid: String) = leaf.getExtensionValue(oid)?.let { ASN1OctetString.getInstance(it).octets }
        val access = extension(Extension.authorityInfoAccess.id)?.let { AuthorityInformationAccess.getInstance(it) }
        if (access?.accessDescriptions?.any { it.accessMethod == AccessDescription.id_ad_ocsp } == true) return null
        val points = extension(Extension.cRLDistributionPoints.id) ?: return null
        for (point in CRLDistPoint.getInstance(points).distributionPoints) {
            val name = point.distributionPoint ?: continue
            if (name.type != DistributionPointName.FULL_NAME) continue
            for (entry in GeneralNames.getInstance(name.name).names) {
                if (entry.tagNo != GeneralName.uniformResourceIdentifier) continue
                httpsLocation(entry.name.toString())?.let { return it }
            }
        }
        return null
    }

    fun httpsLocation(uri: String): String? = crlLocation.matchEntire(uri)?.let { "https://${it.groupValues[1]}" }

    // Only supply a list for the two CRL-only issuers. PKIX still checks its signature,
    // scope, issuer, validity and leaf serial. Require an affirmative result on this path.
    fun configure(
        leaf: X509Certificate,
        parameters: PKIXParameters,
        checker: PKIXRevocationChecker,
        fetch: (String) -> X509CRL = ::load,
    ) {
        val url = distribution(leaf) ?: return
        val crl = fetch(url)
        val now = parameters.date ?: java.util.Date()
        require(crl.nextUpdate?.after(now) == true && !crl.thisUpdate.after(now))
        parameters.addCertStore(CertStore.getInstance("Collection", CollectionCertStoreParameters(listOf(crl))))
        checker.options = setOf(
            PKIXRevocationChecker.Option.ONLY_END_ENTITY,
            PKIXRevocationChecker.Option.PREFER_CRLS,
            PKIXRevocationChecker.Option.NO_FALLBACK,
        )
    }

    fun parse(input: InputStream): X509CRL = CertificateFactory.getInstance("X.509").generateCRL(input) as X509CRL

    private fun load(url: String): X509CRL {
        client.newCall(Request.Builder().url(url).build()).execute().use { response ->
            check(response.isSuccessful && !response.body.source().request(1024 * 1024 + 1L))
            return parse(response.body.byteStream())
        }
    }
}
