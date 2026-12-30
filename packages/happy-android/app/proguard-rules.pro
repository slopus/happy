# RaTeX exports its JNI functions by their Kotlin class and method names.
-keepclasseswithmembernames class io.ratex.RaTeXEngine {
    native <methods>;
}
# kotlinx.serialization: keep generated serializers for @Serializable classes.
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers @kotlinx.serialization.Serializable class com.slopus.happy.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class com.slopus.happy.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# Navigation's typed enum arguments load the class by the serializer's original
# name (including nested enums), then inspect its constants. Keeping serializer()
# alone doesn't preserve that name, and breaks graph construction after R8.
-keep @kotlinx.serialization.Serializable enum com.slopus.happy.** {
    *;
}

# BouncyCastle is used through its low-level classes only; R8 strips the rest.
-dontwarn org.bouncycastle.**

# Credential Manager finds its Google Play services provider by reflection
# (developer.android.com, "Sign in your user with Credential Manager").
-if class androidx.credentials.CredentialManager
-keep class androidx.credentials.playservices.** {
  *;
}

# Happy Calls' core (packages/happy-calls-core): UniFFI's Kotlin binds the library's functions
# through JNA, which finds them, its structures and the listener's callbacks by reflection.
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class uniffi.happy_calls_core.** { *; }
# The widget core's bindings (widget-core/kotlin), the same way.
-keep class uniffi.happy_widget_core.** { *; }
# Rustls resolves these certificate verifier classes through JNI during the call handshake.
-keep,includedescriptorclasses class org.rustls.platformverifier.** { *; }
-dontwarn java.awt.**
