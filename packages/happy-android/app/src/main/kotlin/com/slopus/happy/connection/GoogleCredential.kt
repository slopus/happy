package com.slopus.happy.connection

/** What the phone's Google sign-in gave ([GoogleSignIn.credential]). */
sealed interface GoogleCredential {
    /** Google's ID token, its `aud` the web client, its `nonce` the one asked with. */
    data class Token(val idToken: String) : GoogleCredential

    /** The person closed the sheet. */
    data object Cancelled : GoogleCredential

    /** Nothing here to sign in with: no Google account, or no Google Play services. The browser's sign-in can still go. */
    data object Unavailable : GoogleCredential

    /** Google refused or broke (a package and SHA-1 it doesn't know is one); logged, never the token. */
    data object Failed : GoogleCredential
}
