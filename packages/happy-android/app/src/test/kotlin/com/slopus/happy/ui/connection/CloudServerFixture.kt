package com.slopus.happy.ui.connection

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.HttpsTransport
import kotlinx.coroutines.runBlocking
import mockwebserver3.MockWebServer
import okhttp3.Protocol
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate

/** Runs [body] with the app's own client of a TLS server on this computer. */
internal fun served(body: (MockWebServer, AgentClient) -> Unit) {
    val certificate = HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
    val roots = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    MockWebServer().use { server ->
        server.useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        server.protocols = listOf(Protocol.HTTP_1_1)
        server.start()
        val transport = HttpsTransport(AgentOrigin.parse("https://localhost:${server.port}"), roots.sslSocketFactory())
        try {
            body(server, AgentClient(transport, "fixture-token", cloud = true))
        } finally {
            runBlocking { transport.close() }
        }
    }
}
