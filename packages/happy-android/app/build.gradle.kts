import java.io.ByteArrayOutputStream
import java.security.MessageDigest
import java.util.Properties
import javax.inject.Inject
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.androidx.baselineprofile)
}

// One application ID per build type, preserving the existing store identities:
//   debug   -> development variant
//   preview -> preview variant
//   release -> production variant
// and one of our own that never ships:
//   bench   -> release code, debug-signed, installed beside the others (research/cold-start.md)
val applicationIds = mapOf(
    "debug" to "com.slopus.happy.dev",
    "preview" to "com.slopus.happy.preview",
    "release" to "com.ex3ndr.happy",
    "bench" to "com.slopus.happy.bench",
    "nogms" to "com.slopus.happy.nogms",
)

// The commit the build is from, for Settings > Version: the environment's, else git's.
fun git(vararg args: String): String? = runCatching {
    providers.exec {
        commandLine("git", *args)
        isIgnoreExitValue = true
    }.standardOutput.asText.get().trim().ifEmpty { null }
}.getOrNull()
val buildCommitSha = providers.environmentVariable("HAPPY_BUILD_COMMIT_SHA").orNull
    ?: providers.environmentVariable("GITHUB_SHA").orNull
    ?: git("rev-parse", "HEAD")
val buildCommitTimestamp = providers.environmentVariable("HAPPY_BUILD_COMMIT_TIMESTAMP").orNull
    ?: git("show", "-s", "--format=%cI", buildCommitSha ?: "HEAD")

// Existing public SDK key. Supply it at build time; local builds
// without a key keep purchases unavailable, without configuring an anonymous user.
val revenueCatGoogleKey = providers.environmentVariable("EXPO_PUBLIC_REVENUE_CAT_GOOGLE").orNull
    ?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.revenueCatGoogleKey").orNull.orEmpty()

// Happy Cloud (the account menu's "Connect to Happy Cloud"): the one domain
// every server (<name>.BASE) lives under, compiled in. HAPPY_CLOUD_BASE or -Phappy.cloudBase points a build
// at another deployment.
val happyCloudBase = providers.environmentVariable("HAPPY_CLOUD_BASE").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.cloudBase").orNull?.takeIf { it.isNotBlank() }
    ?: "happy-clusters.com"

// Happy Cloud's accounts service, where the person signs in for an identity
// token: its own origin, apart from HAPPY_CLOUD_BASE. HAPPY_CLOUD_ACCOUNTS
// or -Phappy.cloudAccounts points a build at another one.
val happyCloudAccounts = providers.environmentVariable("HAPPY_CLOUD_ACCOUNTS").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.cloudAccounts").orNull?.takeIf { it.isNotBlank() }
    ?: "https://auth.happy.engineering"

// Happy Cloud's API, the cluster's: the account session (from the accounts
// service's identity token), servers, server tokens and invites, and the one
// token endpoint every Happy Cloud refresh goes to. HAPPY_CLOUD_API or
// -Phappy.cloudApi points a build at another one; https://api.BASE otherwise.
val happyCloudApi = providers.environmentVariable("HAPPY_CLOUD_API").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.cloudApi").orNull?.takeIf { it.isNotBlank() }
    ?: "https://api.$happyCloudBase"

// Happy Cloud's web app, where a server's settings the phone has no page for
// are (<name>.WEB/settings/<page>), and whose /join is where invite links
// live (https://WEB/join#<token>), which every build claims (the main
// manifest's MainActivity). HAPPY_CLOUD_WEB or -Phappy.cloudWeb points a build
// at another one.
val happyCloudWeb = providers.environmentVariable("HAPPY_CLOUD_WEB").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.cloudWeb").orNull?.takeIf { it.isNotBlank() }
    ?: "happybases.com"

// Sign in with Google for the Happy Cloud account: the accounts service's web
// OAuth client (project happy-coder-9fe36), which Google's ID tokens are issued
// to and the service checks as their audience. Public, the same for every
// variant; Google tells the variants apart by package and signing SHA-1.
// HAPPY_CLOUD_GOOGLE_CLIENT_ID or -Phappy.cloudGoogleClientId points a build at
// another accounts deployment's client.
val happyCloudGoogleClientId = providers.environmentVariable("HAPPY_CLOUD_GOOGLE_CLIENT_ID").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.cloudGoogleClientId").orNull?.takeIf { it.isNotBlank() }
    ?: "902947412706-bem666be0cu3ju6lnic2go91hsl256co.apps.googleusercontent.com"

// The agent connection voice call's public ElevenLabs agent
// (docs/agent-voice-call.md): never in the repository, so from the
// environment, -Phappy.callAgentV3Id or the ignored local.properties. Named
// for the tools this code calls (v3), so an older agent's ID, set under the
// old HAPPY_CALL_AGENT_ID or happy.callAgentId, never reaches it. Without it
// the voice button says voice isn't set up.
val callAgentId = providers.environmentVariable("HAPPY_CALL_AGENT_V3_ID").orNull?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.callAgentV3Id").orNull?.takeIf { it.isNotBlank() }
    ?: Properties().apply {
        providers.fileContents(rootProject.layout.projectDirectory.file("local.properties")).asText.orNull?.let { load(it.reader()) }
    }.getProperty("happy.callAgentV3Id")?.takeIf { it.isNotBlank() }

// PostHog's public project key (the existing environment variable is retained):
// :analytics sends its events and asks this install's feature flags with it,
// from release and preview builds. Without one nothing is sent and every flag is off.
val postHogKey = providers.environmentVariable("EXPO_PUBLIC_POSTHOG_API_KEY").orNull
    ?.takeIf { it.isNotBlank() }
    ?: providers.gradleProperty("happy.postHogKey").orNull.orEmpty()

// Native version ownership. versionName is CalVer YYYY.M.C, written here at
// release time by scripts/native-version.cjs (see AGENTS.md, "Versions and
// signing"). Store builds must provide a versionCode above the last published
// build; local builds default to 1.
val defaultVersionName = "2026.12.7"
val versionNameValue = providers.environmentVariable("HAPPY_VERSION_NAME").orNull
    ?: providers.gradleProperty("happy.versionName").orNull
    ?: defaultVersionName
val calVer = Regex("""[1-9]\d{3}\.([1-9]|1[0-2])\.[1-9]\d*""")
val versionCodeValue = (providers.environmentVariable("HAPPY_VERSION_CODE").orNull
    ?: providers.gradleProperty("happy.versionCode").orNull)
    ?.let { requireNotNull(it.toIntOrNull()?.takeIf { code -> code > 0 }) { "versionCode must be a positive integer, got '$it'" } }

// Signing for the store variants, from the environment or a gitignored
// keystore.properties beside settings.gradle.kts (keystore.properties.example
// lists the keys). Nothing is checked in. Without them release builds
// unsigned and preview debug-signed, so local builds keep working.
val keystoreProperties = Properties().apply {
    providers.fileContents(rootProject.layout.projectDirectory.file("keystore.properties")).asText.orNull?.let { load(it.reader()) }
}

class SigningKey(val storeFile: File, val storePassword: String, val keyAlias: String, val keyPassword: String)

fun signingKey(variant: String): SigningKey? {
    val env = "HAPPY_${variant.uppercase()}"
    fun value(envName: String, property: String): String? =
        providers.environmentVariable("${env}_$envName").orNull?.ifEmpty { null } ?: keystoreProperties.getProperty("$variant.$property")?.ifEmpty { null }
    val store = value("KEYSTORE", "storeFile") ?: return null
    return SigningKey(
        storeFile = rootProject.file(store),
        storePassword = requireNotNull(value("KEYSTORE_PASSWORD", "storePassword")) { "$variant signing: storePassword is missing" },
        keyAlias = requireNotNull(value("KEY_ALIAS", "keyAlias")) { "$variant signing: keyAlias is missing" },
        keyPassword = requireNotNull(value("KEY_PASSWORD", "keyPassword")) { "$variant signing: keyPassword is missing" },
    )
}
// The ABIs the app ships, each with every native library, the calls and widget
// cores included (their build-android.sh, verify<Variant>CallsCoreAbis and WidgetCoreAbis). Not x86, whose phones ended before API 26
// and for which ratex has no build; nor JNA's armeabi and mips, which no API 26 device runs.
val shippedAbis = listOf("arm64-v8a", "armeabi-v7a", "x86_64")

// The app's languages, as BCP 47 tags: Languages.supported, res/xml/locales_config.xml
// and the values-* string resources say the same thirteen (checkTranslations).
val appLocales = listOf("en", "ru", "pl", "es", "it", "pt", "ca", "zh-Hans", "zh-Hant", "ja", "de", "ko", "fr")
/** A tag's resource qualifier: `zh-Hans` -> `b+zh+Hans`. */
fun resourceQualifier(tag: String): String = if ('-' in tag) "b+" + tag.replace('-', '+') else tag
val translationLintChecks = listOf(
    "MissingTranslation", "ExtraTranslation", "MissingQuantity", "ImpliedQuantity", "PluralsCandidate",
    "StringFormatMatches", "StringFormatInvalid", "StringFormatCount", "SetTextI18n", "HardcodedText",
)

// Unit test JVMs side by side: happy.testForks, else one per four cores up to four. A build box
// with the memory for it sets more in its own gradle.properties (tools/warm/build.sh).
val testForks = providers.gradleProperty("happy.testForks").orNull?.toInt()
    ?: (Runtime.getRuntime().availableProcessors() / 4).coerceIn(1, 4)

val releaseKey = signingKey("release")
val previewKey = signingKey("preview")

android {
    namespace = "com.slopus.happy"
    compileSdk = libs.versions.android.compileSdk.get().toInt()
    // The NDK that builds the Rust cores (buildCallsCore, buildWidgetCore) also strips every library and extracts
    // the bundle's native symbols: the SDK's ndk/<version>, else ANDROID_NDK_HOME's, which must
    // be that version.
    ndkVersion = libs.versions.android.ndk.get()
    providers.environmentVariable("ANDROID_NDK_HOME").orNull?.let { ndkPath = it }

    defaultConfig {
        applicationId = applicationIds.getValue("release")
        minSdk = libs.versions.android.minSdk.get().toInt()
        targetSdk = libs.versions.android.targetSdk.get().toInt()
        versionCode = versionCodeValue ?: 1
        versionName = versionNameValue
        ndk { abiFilters += shippedAbis }
        // Instrumented device checks only (src/androidTest); nothing of it reaches an APK we ship.
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        buildConfigField("String", "DEFAULT_SERVER_URL", "\"https://api.cluster-fluster.com\"")
        buildConfigField("boolean", "PLAY_ENABLED", "true")
        buildConfigField("String", "HAPPY_CLOUD_BASE", groovy.json.JsonOutput.toJson(happyCloudBase))
        buildConfigField("String", "HAPPY_CLOUD_ACCOUNTS", groovy.json.JsonOutput.toJson(happyCloudAccounts))
        buildConfigField("String", "HAPPY_CLOUD_API", groovy.json.JsonOutput.toJson(happyCloudApi))
        buildConfigField("String", "HAPPY_CLOUD_WEB", groovy.json.JsonOutput.toJson(happyCloudWeb))
        manifestPlaceholders["happyCloudWebHost"] = happyCloudWeb
        buildConfigField("String", "GOOGLE_SERVER_CLIENT_ID", groovy.json.JsonOutput.toJson(happyCloudGoogleClientId))
        buildConfigField("String", "REVENUE_CAT_GOOGLE_KEY", groovy.json.JsonOutput.toJson(revenueCatGoogleKey))
        buildConfigField("String", "POSTHOG_KEY", groovy.json.JsonOutput.toJson(postHogKey))
        buildConfigField("String", "CALL_AGENT_ID", callAgentId?.let { groovy.json.JsonOutput.toJson(it.trim()) } ?: "null")
        buildConfigField("String", "BUILD_COMMIT_SHA", buildCommitSha?.let { "\"$it\"" } ?: "null")
        buildConfigField("String", "BUILD_COMMIT_TIMESTAMP", buildCommitTimestamp?.let { "\"$it\"" } ?: "null")
    }

    signingConfigs {
        releaseKey?.let { key ->
            create("release") {
                storeFile = key.storeFile
                storePassword = key.storePassword
                keyAlias = key.keyAlias
                keyPassword = key.keyPassword
            }
        }
        previewKey?.let { key ->
            create("preview") {
                storeFile = key.storeFile
                storePassword = key.storePassword
                keyAlias = key.keyAlias
                keyPassword = key.keyPassword
            }
        }
    }

    buildTypes {
        debug {
            resValue("string", "app_name", "Happy (dev)")
            // -Phappy.debuggable=false: a debug build ART compiles ahead of time, for
            // frame measurements (research/telegram-chat.md). A debuggable app runs
            // interpreted and reads two to three times slower than it ships.
            isDebuggable = providers.gradleProperty("happy.debuggable").orNull != "false"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            // Embed native symbols in the bundle when the libraries supply them.
            ndk { debugSymbolLevel = "FULL" }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            resValue("string", "app_name", "Happy")
            signingConfig = signingConfigs.findByName("release")
        }
        // Local sideloads have their own identity and no store signing configuration.
        create("nogms") {
            isDebuggable = false
            isMinifyEnabled = true
            isShrinkResources = true
            matchingFallbacks += "release"
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            resValue("string", "app_name", "Happy NoGMS")
            buildConfigField("boolean", "PLAY_ENABLED", "false")
            buildConfigField("String", "GOOGLE_SERVER_CLIENT_ID", "\"\"")
            buildConfigField("String", "REVENUE_CAT_GOOGLE_KEY", "\"\"")
        }
        create("preview") {
            isMinifyEnabled = true
            isShrinkResources = true
            // Preview does not inherit release's native symbol configuration.
            ndk { debugSymbolLevel = "FULL" }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            matchingFallbacks += "release"
            resValue("string", "app_name", "Happy (preview)")
            signingConfig = signingConfigs.findByName("preview") ?: signingConfigs.getByName("debug")
        }
        // Release code after R8, installable beside the dev build: what cold start is
        // measured on (benchmark/, research/cold-start.md). Its manifest adds the
        // fixture account (src/bench).
        create("bench") {
            initWith(getByName("release"))
            matchingFallbacks += "release"
            isProfileable = true
            resValue("string", "app_name", "Happy (bench)")
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
        resValues = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // The thirteen languages and nothing else: dependencies' other translations would make
    // Android think the app speaks them (and pick their words for parts of the screen).
    androidResources {
        localeFilters += appLocales.map(::resourceQualifier)
    }

    // The translation gate (AGENTS.md, Localization): each of these is an error, and every
    // assemble and bundle runs lint<Variant> (below), so a missing, extra or mismatched
    // translation fails the build. Lint here checks only these; -Phappy.lint=all runs every
    // check, and -x lintDebug skips the gate for a quick local loop.
    lint {
        error += translationLintChecks
        if (providers.gradleProperty("happy.lint").orNull != "all") checkOnly += translationLintChecks
        abortOnError = true
        checkDependencies = false
        ignoreTestSources = true
    }

    // The language picker switches locale in the app (ui/settings/LocalizedContent.kt),
    // so a Play bundle must keep every language rather than only the device's.
    bundle {
        language {
            enableSplit = false
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
            excludes += "/META-INF/versions/9/OSGI-INF/MANIFEST.MF"
        }
    }

    // Happy Cloud's connect flow is one Lean model for every client (packages/happy-cloud-flow): its
    // vectors are read where the model writes them, never copied here (CloudFlowVectorsTest).
    sourceSets.getByName("test").resources.srcDir("../../happy-cloud-flow/vectors")

    // Happy Calls' media transport is the shared Rust core (packages/happy-calls-core), the one
    // happy-ios runs: its committed UniFFI bindings compile here, and its libraries come from
    // buildCallsCore below.
    sourceSets.getByName("main").kotlin.srcDir("../../happy-calls-core/kotlin")
    sourceSets.getByName("main").jniLibs.srcDir("../../happy-calls-core/dist/android/jniLibs")

    // Share the Play adapters and their SDK tests only among Play-enabled builds.
    sourceSets.matching { it.name in applicationIds.keys - "nogms" || it.name in setOf("benchmarkBench", "nonMinifiedBench") }.configureEach {
        kotlin.srcDir("src/play/kotlin")
        manifest.srcFile("src/play/AndroidManifest.xml")
    }
    sourceSets.getByName("nogms").apply {
        kotlin.srcDir("src/nogms/kotlin")
        manifest.srcFile("src/nogms/AndroidManifest.xml")
    }
    sourceSets.matching { it.name in setOf("testDebug", "testRelease", "testPreview", "testBench") }.configureEach {
        kotlin.srcDir("src/testPlay/kotlin")
    }
    // Widgets' scripts run in the shared Rust widget core (packages/happy-widget-core, a copy never
    // edited here): its bindings, which the copy lacks, are committed in widget-core/kotlin
    // (widget-core/bindings.sh makes them), its libraries come from buildWidgetCore below.
    sourceSets.getByName("main").kotlin.srcDir("../widget-core/kotlin")
    sourceSets.getByName("main").jniLibs.srcDir("../../happy-widget-core/clients/widget-core/dist/android/jniLibs")

    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                // Robolectric's SDK 36 runtime reaches into JDK internals.
                it.jvmArgs(
                    "--add-exports=java.base/jdk.internal.access=ALL-UNNAMED",
                    "--add-opens=java.base/java.io=ALL-UNNAMED",
                )
                // Each worker runs its share of the suite. Robolectric's own share (its sandboxes, each
                // with the framework's resources, and native text layouts it never frees) is ~400 MB
                // of the default 512 MB by the end, which left no room for a test's own.
                it.maxHeapSize = "1g"
                it.maxParallelForks = testForks
            }
        }
    }
}

// Firebase without the google-services plugin, so a build without a
// google-services.json still works (push then reports unsupported). The
// file is app/google-services.json. Each variant gets the resources
// the plugin would generate for the client whose package name is its
// application id; push/FirebaseStart.kt reads them where push first needs Firebase.
val googleServices: Map<*, *>? = file("google-services.json")
    .takeIf { it.exists() }
    ?.let { groovy.json.JsonSlurper().parse(it) as Map<*, *> }

fun firebaseResources(applicationId: String): Map<String, String> {
    val json = googleServices ?: return emptyMap()
    val project = json["project_info"] as Map<*, *>
    val client = (json["client"] as List<*>).map { it as Map<*, *> }.firstOrNull {
        ((it["client_info"] as Map<*, *>)["android_client_info"] as Map<*, *>)["package_name"] == applicationId
    } ?: return emptyMap()
    val apiKey = ((client["api_key"] as List<*>).firstOrNull() as Map<*, *>?)?.get("current_key") as String?
    return listOfNotNull(
        "google_app_id" to (client["client_info"] as Map<*, *>)["mobilesdk_app_id"] as String,
        "gcm_defaultSenderId" to project["project_number"] as String,
        (project["project_id"] as String?)?.let { "project_id" to it },
        (project["storage_bucket"] as String?)?.let { "google_storage_bucket" to it },
        apiKey?.let { "google_api_key" to it },
        apiKey?.let { "google_crash_reporting_api_key" to it },
    ).toMap()
}

// A signed store build with the default versionCode would collide with every
// earlier upload, and one whose versionName isn't CalVer breaks the scheme:
// refuse it rather than find out at the Play console.
// The checks run first in the variant's build (pre<Variant>Build), not after R8.
tasks.configureEach {
    if (name == "preReleaseBuild" || name == "prePreviewBuild") {
        val taskName = if (name == "preReleaseBuild") "release build" else "preview build"
        val signed = if (name == "preReleaseBuild") releaseKey != null else previewKey != null
        val versionCodeSet = versionCodeValue != null
        val versionName = versionNameValue
        val versionNameCalVer = calVer.matches(versionName)
        doFirst {
            check(!signed || versionCodeSet) {
                "A signed $taskName needs a versionCode above the last store upload: set HAPPY_VERSION_CODE or -Phappy.versionCode"
            }
            check(!signed || versionNameCalVer) {
                "A signed $taskName needs a CalVer versionName (YYYY.M.C, e.g. 2026.11.1), got '$versionName': see scripts/native-version.cjs"
            }
        }
    }
}

// A store build without the voice agent ships a voice button that only says
// voice isn't set up: every release and preview build, signed or not, needs
// HAPPY_CALL_AGENT_V3_ID (an ElevenLabs agent ID, as CallAgent.id reads it).
// CI, which has no secrets, says so with HAPPY_RELEASE_WITHOUT_CALL_AGENT=1.
// Debug, bench and tests never need it.
tasks.configureEach {
    if (name == "preReleaseBuild" || name == "prePreviewBuild") {
        val taskName = if (name == "preReleaseBuild") "release build" else "preview build"
        val agentId = callAgentId?.trim()
        val agentIdValid = agentId != null && Regex("agent_[A-Za-z0-9_]+").matches(agentId)
        val waived = providers.environmentVariable("HAPPY_RELEASE_WITHOUT_CALL_AGENT").orNull == "1"
        doFirst {
            if (waived && !agentIdValid) {
                logger.warn("HAPPY_RELEASE_WITHOUT_CALL_AGENT=1: this $taskName has no voice agent; voice says it isn't set up.")
            }
            check(waived || agentIdValid) {
                if (agentId == null) {
                    "A $taskName needs the voice agent: set HAPPY_CALL_AGENT_V3_ID (or -Phappy.callAgentV3Id) to the v3 agent's ID. The old HAPPY_CALL_AGENT_ID is ignored. See docs/agent-voice-call.md"
                } else {
                    "A $taskName needs the voice agent, and HAPPY_CALL_AGENT_V3_ID isn't an ElevenLabs agent ID (agent_…)."
                }
            }
        }
    }
}

androidComponents {
    onVariants { variant ->
        // -Phappy.applicationId=com.slopus.happy.chatbench: a measuring build installed beside the
        // signed-in dev app, never over it (research/telegram-chat.md).
        // The baseline profile plugin's build types (nonMinified*, benchmark*) are the bench app's.
        val applicationId = providers.gradleProperty("happy.applicationId").orNull
            ?: applicationIds[variant.buildType] ?: applicationIds.getValue("bench")
        variant.applicationId.set(applicationId)
        if (variant.buildType == "nogms") {
            // Sideloaded APKs don't get the store's download compression or ABI selection.
            variant.packaging.jniLibs.useLegacyPackaging.set(true)
            variant.packaging.dex.useLegacyPackaging.set(true)
        }
        // The system doesn't compile a debuggable app on install: it runs from the APK, and with
        // the dex deflated, every cold start first inflated all of it, about 200 ms on the Fold.
        // Stored, it is mapped from the APK as it is (research/cold-start.md).
        if (variant.debuggable) variant.packaging.dex.useLegacyPackaging.set(false)
        if (variant.buildType != "nogms") firebaseResources(applicationId).forEach { (name, value) ->
            variant.resValues.put(variant.makeResValueKey("string", name), com.android.build.api.variant.ResValue(value))
        }
    }
}

/**
 * The release APK can't be run here, so after R8 this reads what it kept:
 * every `@Serializable` type in the sources keeps a `serializer()` by rule
 * (Navigation's routes and reified decoding look it up reflectively), serialized
 * enums keep their class names and values() for Navigation's EnumNavType, the
 * manifest's own components survive, and the merged manifest still has the
 * Play Store `<queries>` entry, the App Link, the FCM service and the
 * default notification channel. assembleRelease runs it.
 */
abstract class VerifyReleaseKeeps : DefaultTask() {
    @get:InputFile abstract val seeds: RegularFileProperty
    @get:InputFile abstract val mapping: RegularFileProperty
    @get:InputFile abstract val manifest: RegularFileProperty
    @get:InputFiles abstract val sources: ConfigurableFileCollection
    @get:OutputFile abstract val report: RegularFileProperty

    @TaskAction
    fun verify() {
        val problems = mutableListOf<String>()
        val seedLines = seeds.get().asFile.readLines()
        val serializerOwners = seedLines
            .filter { it.endsWith("kotlinx.serialization.KSerializer serializer()") }
            .map { it.substringBefore(':').removeSuffix("\$Companion") }
            .toSet()
        val withSerializer = serializerOwners.map { it.split('.', '$').last() }.toSet()
        val declaration = Regex("""@Serializable\b(?:\([^)]*\))?(?:\s|@\w+(?:\([^)]*\))?)*(?:(?:public|internal|private|data|sealed|enum|value|abstract|open)\s+)*(?:class|object|interface)\s+(\w+)""")
        val sourceTexts = sources.files.filter { it.extension == "kt" }.map { it.readText() }
        val serializable = sourceTexts
            .flatMap { text -> declaration.findAll(text).map { it.groupValues[1] }.toList() }
            .toSortedSet()
        if (serializable.isEmpty()) problems += "no @Serializable types found in the sources"
        (serializable - withSerializer).forEach { problems += "R8 kept no serializer() for @Serializable $it" }

        // Seeds use original names, even when R8 renames the class. Check the
        // mapping too: EnumNavType resolves the serial descriptor's class name,
        // then calls getEnumConstants() (which requires values()). Recover binary
        // nested names from the serializer owners, rather than assuming every
        // enum is top-level or hard-coding today's route argument types.
        val classMapping = mapping.get().asFile.useLines { lines ->
            val entry = Regex("""^(\S+) -> (\S+):$""")
            lines.mapNotNull { entry.matchEntire(it)?.destructured?.let { (from, to) -> from to to } }.toMap()
        }
        val enumDeclaration = Regex("""\benum\s+class\s+(\w+)$""")
        val serializedEnums = sourceTexts.flatMap { text ->
            val packageName = Regex("""(?m)^package\s+([\w.]+)""").find(text)?.groupValues?.get(1)
            declaration.findAll(text).mapNotNull { enumDeclaration.find(it.value)?.groupValues?.get(1) }
                .flatMap { name ->
                    val owners = serializerOwners.filter { owner ->
                        owner.substringBeforeLast('.') == packageName && owner.split('.', '$').last() == name
                    }
                    if (owners.isEmpty()) problems += "R8 kept no serializer owner for enum $packageName.$name"
                    owners.asSequence()
                }.toList()
        }.toSortedSet()
        serializedEnums.forEach { name ->
            if (classMapping[name] != name) problems += "Navigation enum $name was removed or renamed to ${classMapping[name]}"
            if ("$name: $name[] values()" !in seedLines) problems += "Navigation enum $name lost values() for getEnumConstants()"
        }

        // Gson reads the public agent's token by this field's name; renamed, every call connects with none.
        if ("io.elevenlabs.network.TokenResponse: java.lang.String token" !in seedLines) {
            problems += "ElevenLabs TokenResponse.token is not kept for Gson"
        }

        val xml = manifest.get().asFile.readText()
        val kept = seedLines.filter { ':' !in it }.toSet()
        // An activity-alias names no class of its own: its targetActivity is the activity.
        val aliases = Regex("""<activity-alias\s[^>]*?android:name="([^"]+)"""").findAll(xml).map { it.groupValues[1] }.toSet()
        Regex("""android:name="(com\.slopus\.happy\.[\w.]+)"""").findAll(xml).map { it.groupValues[1] }.toSet()
            .filter { it !in kept && it !in aliases }
            .forEach { problems += "manifest component $it is not kept by R8" }
        // The element: its opening tag alone when self-closed, else up to its closing tag.
        fun component(tag: String, name: String): String? {
            val open = Regex("""<$tag\s[^>]*?android:name="$name"[^>]*>""").find(xml) ?: return null
            if (open.value.endsWith("/>")) return open.value
            val end = xml.indexOf("</$tag>", open.range.last)
            return if (end < 0) null else xml.substring(open.range.first, end)
        }
        if (!Regex("""<queries>[\s\S]*?<package android:name="com\.android\.vending"""").containsMatchIn(xml)) {
            problems += "<queries> lost com.android.vending (ReviewPrompt looks for the Play Store)"
        }
        val activity = component("activity", "com.slopus.happy.MainActivity")
        if (activity == null || "android:exported=\"true\"" !in activity) problems += "MainActivity is not exported"
        if (activity == null || !Regex("""autoVerify="true"[\s\S]*?android:host="app\.happy\.engineering"""").containsMatchIn(activity)) {
            problems += "MainActivity lost the verified App Link for app.happy.engineering"
        }
        val messaging = component("service", "com.slopus.happy.push.HappyMessagingService")
        if (messaging == null || "com.google.firebase.MESSAGING_EVENT" !in messaging || "android:exported=\"false\"" !in messaging) {
            problems += "HappyMessagingService is missing, not on MESSAGING_EVENT, or exported"
        }
        val receiver = component("receiver", "com.slopus.happy.push.BackgroundSendReceiver")
        if (receiver == null || "android:exported=\"false\"" !in receiver) problems += "BackgroundSendReceiver is missing or exported"
        val channel = Regex("""const val DEFAULT = "([^"]+)"""").find(
            sources.files.firstOrNull { it.name == "PushNotifications.kt" }?.readText().orEmpty(),
        )?.groupValues?.get(1)
        if (channel == null || !Regex("""default_notification_channel_id"\s+android:value="$channel"""").containsMatchIn(xml)) {
            problems += "FCM's default_notification_channel_id is not NotificationChannels.DEFAULT ($channel)"
        }

        report.get().asFile.writeText(
            if (problems.isEmpty()) "ok: ${serializable.size} serializable types, ${serializedEnums.size} enum names and values(), manifest checked\n" else problems.joinToString("\n"),
        )
        check(problems.isEmpty()) { "Release build safety:\n" + problems.joinToString("\n") { "- $it" } }
    }
}

// The calls core's libraries, built by its own script (cargo-ndk, the NDK and rustup's Android
// targets; packages/happy-calls-core/README.md) whenever its sources change, before the jniLibs
// are merged; unit tests never need them. -Phappy.callsCore=skip packages whatever
// dist/android/jniLibs holds (none: calls say they can't connect). A release or preview build
// refuses to go without them, and without them for every ABI it packages (verify<Variant>CallsCoreAbis).
val callsCore: File = rootDir.resolve("../happy-calls-core")
val callsCoreSkip = providers.gradleProperty("happy.callsCore").orNull == "skip"
val cargoPath = listOfNotNull(System.getProperty("user.home") + "/.cargo/bin", System.getenv("PATH")).joinToString(":")

/** `rustc -vV` on the PATH the core builds with, "none" without one: part of the core's cache key. */
abstract class RustcVersion : ValueSource<String, RustcVersion.Params> {
    interface Params : ValueSourceParameters { val path: Property<String> }
    @get:Inject abstract val exec: ExecOperations

    override fun obtain(): String = runCatching {
        val out = ByteArrayOutputStream()
        exec.exec {
            commandLine("rustc", "-vV")
            environment("PATH", parameters.path.get())
            standardOutput = out
        }
        out.toString().trim()
    }.getOrDefault("none")
}

// The core takes minutes (fat LTO, three ABIs) and is the same for every checkout of the same
// sources, so it goes through the build cache: inputs are relative to the core, plus the
// toolchain (rustc, the NDK) that makes the libraries.
val buildCallsCore = tasks.register<Exec>("buildCallsCore") {
    description = "Builds the Happy Calls core for Android (packages/happy-calls-core/build-android.sh)"
    workingDir = callsCore
    commandLine("bash", "build-android.sh")
    environment("BINDINGS", "0")
    environment("PATH", cargoPath)
    // AGP's NDK (ndkVersion above), resolved only when the core is built.
    val ndk = androidComponents.sdkComponents.ndkDirectory
    doFirst { environment("ANDROID_NDK_HOME", ndk.get().asFile.path) }
    inputs.dir(callsCore.resolve("src")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.files(callsCore.resolve("Cargo.toml"), callsCore.resolve("Cargo.lock"), callsCore.resolve("build-android.sh"))
        .withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.property("ndk", libs.versions.android.ndk.get())
    if (!callsCoreSkip) {
        inputs.property("rustc", providers.of(RustcVersion::class) { parameters.path.set(cargoPath) })
    }
    outputs.dir(callsCore.resolve("dist/android/jniLibs"))
    outputs.cacheIf { true }
    // A local, so the configuration cache keeps no reference to the script.
    val skip = callsCoreSkip
    onlyIf { !skip }
}
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }.configureEach { dependsOn(buildCallsCore) }
tasks.configureEach {
    if (name == "preReleaseBuild" || name == "prePreviewBuild") {
        val skipped = callsCoreSkip
        doFirst { check(!skipped) { "A store build carries the calls core: drop -Phappy.callsCore=skip" } }
    }
}

// The widget core's libraries, built and cached as the calls core's are, from the copy of its
// sources in packages/happy-widget-core. -Phappy.widgetCore=skip packages whatever its
// dist/android/jniLibs holds (none: widgets show what their server drew and run no script);
// a release or preview build refuses it, and has no other way to go without the core.
val widgetCoreCopy: File = rootDir.resolve("../happy-widget-core")
val widgetCore: File = widgetCoreCopy.resolve("clients/widget-core")
val widgetCoreSkip = providers.gradleProperty("happy.widgetCore").orNull == "skip"

/** The committed bindings are the ones of the core's interface as it is: a library refuses others as it loads. */
abstract class CheckWidgetCoreBindings : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.NONE) abstract val sources: ListProperty<File>
    @get:InputFile @get:PathSensitive(PathSensitivity.NONE) abstract val recorded: RegularFileProperty
    @get:OutputFile abstract val report: RegularFileProperty

    @TaskAction
    fun check() {
        val digest = MessageDigest.getInstance("SHA-256")
        sources.get().forEach { digest.update(it.readBytes()) }
        val actual = digest.digest().joinToString("") { "%02x".format(it) }
        check(actual == recorded.get().asFile.readText().trim()) {
            "The widget core's interface changed since widget-core/kotlin was generated: run packages/happy-android/widget-core/bindings.sh"
        }
        report.get().asFile.writeText("ok\n")
    }
}
val checkWidgetCoreBindings = tasks.register<CheckWidgetCoreBindings>("checkWidgetCoreBindings") {
    // The files bindings.sh hashes, in its order.
    sources.set(listOf("src/native.rs", "uniffi.toml", "Cargo.toml").map(widgetCore::resolve))
    recorded.set(rootDir.resolve("widget-core/kotlin.sha256"))
    report.set(layout.buildDirectory.file("reports/checkWidgetCoreBindings.txt"))
}
val buildWidgetCore = tasks.register<Exec>("buildWidgetCore") {
    description = "Builds the widget core for Android (packages/happy-widget-core/clients/widget-core/build-android.sh)"
    dependsOn(checkWidgetCoreBindings)
    workingDir = widgetCore
    commandLine("bash", "build-android.sh")
    environment("BINDINGS", "0")
    environment("ABIS", shippedAbis.joinToString(" "))
    environment("PATH", cargoPath)
    val ndk = androidComponents.sdkComponents.ndkDirectory
    doFirst { environment("ANDROID_NDK_HOME", ndk.get().asFile.path) }
    // The core, hc-genui and the spec files it embeds; not what the builds leave there.
    inputs.files(fileTree(widgetCoreCopy) {
        include("Cargo.toml", "crates/**", "docs/**")
        include("clients/widget-core/src/**", "clients/widget-core/Cargo.*", "clients/widget-core/build-android.sh")
        exclude("**/target/**", "**/dist/**")
    }).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.property("abis", shippedAbis)
    inputs.property("ndk", libs.versions.android.ndk.get())
    if (!widgetCoreSkip) {
        inputs.property("rustc", providers.of(RustcVersion::class) { parameters.path.set(cargoPath) })
    }
    outputs.dir(widgetCore.resolve("dist/android/jniLibs"))
    outputs.cacheIf { true }
    val skip = widgetCoreSkip
    onlyIf { !skip }
}
tasks.matching { it.name.startsWith("merge") && it.name.endsWith("JniLibFolders") }.configureEach { dependsOn(buildWidgetCore) }
tasks.configureEach {
    if (name == "preReleaseBuild" || name == "prePreviewBuild") {
        val skipped = widgetCoreSkip
        doFirst { check(!skipped) { "A store build carries the widget core: drop -Phappy.widgetCore=skip" } }
    }
}

/** What a server gives widgets by hash, their preamble and their pages' base styles, for the fixtures, which have none to ask: debug assets, never a store build's. */
abstract class WidgetTextAssets : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.NAME_ONLY) abstract val texts: ConfigurableFileCollection
    @get:OutputDirectory abstract val assets: DirectoryProperty

    @TaskAction
    fun copy() {
        for (text in texts) text.copyTo(assets.get().file("widgets/${text.name}").asFile, overwrite = true)
    }
}
val debugWidgetTexts = tasks.register<WidgetTextAssets>("debugWidgetTexts") {
    texts.from(listOf("preamble.py", "page.css").map { widgetCoreCopy.resolve("crates/hc-genui/widget/$it") })
}
androidComponents.onVariants(androidComponents.selector().withBuildType("debug")) { variant ->
    variant.sources.assets?.addGeneratedSourceDirectory(debugWidgetTexts, WidgetTextAssets::assets)
}

/**
 * A phone installs one ABI's libraries, the best it runs of those the app
 * ships, so a shared core must be in every shipped ABI: a phone with a
 * 32-bit userspace takes armeabi-v7a, and a core only for arm64-v8a there
 * leaves it without calls or widget scripts. Reads the variant's merged native
 * libraries, before abiFilters drops the rest.
 */
abstract class VerifyCoreAbis : DefaultTask() {
    @get:InputFiles abstract val nativeLibs: ConfigurableFileCollection
    @get:Input abstract val library: Property<String>
    @get:Input abstract val abis: ListProperty<String>
    @get:OutputFile abstract val report: RegularFileProperty

    @TaskAction
    fun verify() {
        val libs = nativeLibs.asFileTree.files.filter { it.extension == "so" }.groupBy({ it.parentFile.name }, { it.name })
        val missing = abis.get().filter { library.get() !in libs[it].orEmpty() }
        check(missing.isEmpty()) { "${library.get()} is missing for ${missing.joinToString()}: its build-android.sh must build every ABI in abiFilters" }
        report.get().asFile.writeText("ok: ${library.get()} in ${abis.get().joinToString()}\n")
    }
}
for (variant in listOf("Release", "Preview", "Nogms")) for ((core, so) in mapOf("CallsCore" to "libhappy_calls_core.so", "WidgetCore" to "libhappy_widget_core.so")) {
    val verify = tasks.register<VerifyCoreAbis>("verify$variant${core}Abis") {
        nativeLibs.from(tasks.named("merge${variant}NativeLibs"))
        library.set(so)
        abis.set(shippedAbis)
        report.set(layout.buildDirectory.file("reports/verify$variant${core}Abis.txt"))
    }
    tasks.matching { it.name == "assemble$variant" || it.name == "bundle$variant" }.configureEach { dependsOn(verify) }
}

/**
 * What lint can't see about translations, before anything compiles:
 *
 * - No user-visible English in Kotlin: `Text("…")` or `contentDescription = "…"`
 *   with words in the literal (string templates don't count), or a plural
 *   written by hand (`if (n == 1) "file" else "files"`, `if (n == 1)
 *   stringResource(…)`), which is wrong in Russian and Polish. Text people
 *   see is a resource (AGENTS.md, Localization).
 * - No `Locale.US`, `Locale.ENGLISH` or `Locale.UK` in ui/: dates, numbers and
 *   lists people read are formatted in the app's locale.
 *   A line that must keep one says why with `// i18n-ignore: <reason>`
 *   (brand names, code, sample input, text for a model or a machine).
 * - The languages agree: locales_config.xml and the values-* folders with
 *   strings.xml are exactly [locales].
 * - The generated strings.xml are from the shared catalogs as they are now
 *   (translation-vectors.json's hashes): else run tools/translations/generate.mjs.
 */
abstract class CheckTranslations : DefaultTask() {
    @get:InputFiles abstract val sources: ConfigurableFileCollection
    @get:InputDirectory abstract val res: DirectoryProperty
    @get:InputDirectory abstract val catalogs: DirectoryProperty
    @get:InputFile abstract val vectors: RegularFileProperty
    @get:Input abstract val locales: ListProperty<String>
    @get:OutputFile abstract val report: RegularFileProperty

    @TaskAction
    fun check() {
        val problems = mutableListOf<String>()
        val root = res.get().asFile.parentFile.parentFile.parentFile
        val words = Regex("""\p{L}{2,}""")
        fun visible(literal: String) = words.containsMatchIn(
            literal.replace(Regex("""\$\{[^}]*\}"""), "").replace(Regex("""\$[A-Za-z_]\w*"""), "").replace(Regex("""\\."""), ""),
        )
        val literal = """"((?:[^"\\\n]|\\.)*)""""
        val rules = listOf(
            Regex("""\bText\(\s*(?:text\s*=\s*)?$literal""") to "user-visible text in a Text literal: use a string resource",
            Regex("""\bcontentDescription\s*=\s*$literal""") to "user-visible text in a contentDescription literal: use a string resource",
            Regex("""==\s*1L?\s*\)\s*$literal""") to "a plural written by hand: use <plurals> and pluralResource",
        )
        val handPluralResource = Regex("""==\s*1L?\s*\)\s*(?:stringResource|pluralResource|resources\.getString|context\.getString|getString)\(""")
        val handPluralSuffix = Regex("""==\s*1L?\s*\)\s*"[^"]*"\s*else\s*"s"""")
        val englishLocale = Regex("""\bLocale\.(US|ENGLISH|UK)\b""")
        for (file in sources.files.filter { it.extension == "kt" }.sorted()) {
            val text = file.readText()
            val lines = text.lines()
            val where = file.relativeTo(root).path
            fun lineOf(offset: Int) = text.substring(0, offset).count { it == '\n' }
            fun comment(line: Int) = lines[line].trimStart().let { it.startsWith("*") || it.startsWith("//") || it.startsWith("/*") }
            fun ignored(line: Int) = lines[line].contains("i18n-ignore:") || comment(line)
            for ((rule, message) in rules) for (match in rule.findAll(text)) {
                val line = lineOf(match.groups[1]!!.range.first)
                if (!ignored(line) && !comment(lineOf(match.range.first)) && visible(match.groupValues[1])) problems += "$where:${line + 1}: $message"
            }
            for (match in handPluralResource.findAll(text) + handPluralSuffix.findAll(text)) {
                val line = lineOf(match.range.first)
                if (!ignored(line)) problems += "$where:${line + 1}: a plural written by hand: use <plurals> and pluralResource"
            }
            if ("/ui/" in file.invariantSeparatorsPath) lines.forEachIndexed { index, line ->
                if (englishLocale.containsMatchIn(line) && !ignored(index)) {
                    problems += "$where:${index + 1}: ${englishLocale.find(line)!!.value} in UI code: format in the app's locale (LocalConfiguration.current.locales[0])"
                }
            }
        }

        val tags = locales.get()
        val qualifiers = tags.drop(1).map { if ('-' in it) "b+" + it.replace('-', '+') else it }.toSet()
        val resDir = res.get().asFile
        val folders = resDir.listFiles { dir -> dir.isDirectory && dir.name.startsWith("values-") && File(dir, "strings.xml").exists() }!!
            .map { it.name.removePrefix("values-") }.toSet()
        if (folders != qualifiers) problems += "res: values-* with strings.xml are $folders, the app's languages ${qualifiers.sorted()}"
        val config = Regex("""android:name="([^"]+)"""").findAll(resDir.resolve("xml/locales_config.xml").readText()).map { it.groupValues[1] }.toList()
        if (config != tags) problems += "res/xml/locales_config.xml lists $config, the app's languages $tags"

        val sources = Regex(""""sources":\{([^}]*)\}""").find(vectors.get().asFile.useLines { it.first() })?.groupValues?.get(1).orEmpty()
        for ((name, hash) in Regex(""""([^"]+)":"([0-9a-f]+)"""").findAll(sources).map { it.groupValues[1] to it.groupValues[2] }) {
            val bytes = catalogs.get().asFile.resolve(name).readBytes()
            val actual = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            if (actual != hash) problems += "packages/happy-i18n/translations/$name changed since strings.xml was generated: run `node tools/translations/generate.mjs`"
        }

        check(problems.isEmpty()) { "Translations (AGENTS.md, Localization):\n" + problems.joinToString("\n") { "  $it" } }
        report.get().asFile.writeText("ok\n")
    }
}
val checkTranslations = tasks.register<CheckTranslations>("checkTranslations") {
    sources.from(fileTree("src/main/kotlin"))
    res.set(layout.projectDirectory.dir("src/main/res"))
    catalogs.set(layout.projectDirectory.dir("../../happy-i18n/translations"))
    vectors.set(layout.projectDirectory.file("src/test/resources/translation-vectors.json"))
    locales.set(appLocales)
    report.set(layout.buildDirectory.file("reports/checkTranslations.txt"))
}
tasks.named("preBuild") { dependsOn(checkTranslations) }
for (variant in listOf("Debug", "Release", "Preview", "Bench", "Nogms")) {
    tasks.matching { it.name == "assemble$variant" || it.name == "bundle$variant" }.configureEach { dependsOn("lint$variant") }
}

val verifyReleaseKeeps = tasks.register<VerifyReleaseKeeps>("verifyReleaseKeeps") {
    dependsOn("minifyReleaseWithR8", "mergeReleaseComposeMapping", "processReleaseMainManifest")
    seeds.set(layout.buildDirectory.file("outputs/mapping/release/seeds.txt"))
    mapping.set(layout.buildDirectory.file("outputs/mapping/release/mapping.txt"))
    manifest.set(layout.buildDirectory.file("intermediates/merged_manifest/release/processReleaseMainManifest/AndroidManifest.xml"))
    sources.from(fileTree("src/main/kotlin"))
    report.set(layout.buildDirectory.file("reports/verifyReleaseKeeps.txt"))
}
tasks.matching { it.name == "assembleRelease" }.configureEach { dependsOn(verifyReleaseKeeps) }

kotlin {
    jvmToolchain(libs.versions.java.toolchain.get().toInt())
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

// The Baseline and startup profiles (research/cold-start.md), generated on a device by
// :benchmark's BaselineProfileGenerator into src/main/generated/baselineProfiles, which
// every variant ships. Generated by hand (generateBaselineProfile), never by a build.
baselineProfile {
    mergeIntoMain = true
    saveInSrc = true
    automaticGenerationDuringBuild = false
    // Classes the startup profile names go first in the dex: a cold start pages in less of it.
    dexLayoutOptimization = true
    // Generated against the bench build, the one with the fixture account; merged into main.
    variants {
        create("bench") { from(project(":benchmark")) }
    }
}

// The plugin's copies of the bench build (benchmarkBench measures, nonMinifiedBench
// generates) seed the same fixture account as the bench build itself.
android.sourceSets.matching { it.name == "benchmarkBench" || it.name == "nonMinifiedBench" }.configureEach {
    kotlin.srcDir("src/bench/kotlin")
    manifest.srcFile("src/bench/AndroidManifest.xml")
}

dependencies {
    implementation(project(":crypto"))
    // Product analytics behind one facade; removable with its call sites (AGENTS.md "Analytics").
    implementation(project(":analytics"))
    // Installs the Baseline Profile on sideloaded and pre-Play-cloud-profile installs.
    implementation(libs.androidx.profileinstaller)

    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    // The fold's posture, which the keyboard's height is kept by.
    implementation(libs.androidx.window)
    implementation(libs.androidx.exifinterface)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.webkit)
    implementation(libs.androidx.browser)
    for (variant in applicationIds.keys - "nogms") {
        val play = "${variant}Implementation"
        add(play, libs.androidx.credentials)
        add(play, libs.androidx.credentials.play.services.auth)
        add(play, libs.googleid)
        add(play, libs.firebase.messaging)
        add(play, libs.play.billing)
        add(play, libs.play.review)
    }

    implementation(platform(libs.compose.bom))
    implementation(libs.compose.ui)
    implementation(libs.compose.foundation)
    implementation(libs.compose.material3)
    implementation(libs.compose.ui.tooling.preview)
    // Destination composition/measure attribution in navigation macrobenchmark traces.
    "benchImplementation"(libs.compose.runtime.tracing)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.compose.ui.test.manifest)

    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.okhttp)
    implementation(project(":elevenlabs"))

    // QR codes (AGENTS.md "QR codes"): our own CameraX scanner reads them with
    // ZXing's decoder, so no Play services; ZXing's encoder draws them.
    implementation(libs.camera.camera2)
    implementation(libs.camera.lifecycle)
    implementation(libs.camera.compose)
    implementation(libs.zxing.core)
    implementation(libs.tailcat)
    // The calls core's and the widget core's UniFFI bindings (packages/happy-calls-core/kotlin, widget-core/kotlin).
    implementation(libs.jna) { artifact { type = "aar" } }
    implementation(libs.bouncycastle.prov)


    implementation(libs.coil.compose)
    implementation(libs.lottie.compose)
    implementation(libs.ratex.android)
    implementation(libs.coil.network.okhttp)
    // Animated covers in Feed posts (AnimatedImageDecoder, API 28+), asked for per request.
    implementation(libs.coil.gif)

    testImplementation(libs.junit)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(platform(libs.compose.bom))
    testImplementation(libs.compose.ui.test.junit4)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.okhttp.mockwebserver)
    // Ephemeral trusted/untrusted TLS fixtures, without changing system trust.
    testImplementation(libs.okhttp.tls)
    testImplementation(libs.coil.test)

    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.uiautomator)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    // ChatListBenchmark's Telegram-style RecyclerView cell; not in the app.
    androidTestImplementation(libs.androidx.recyclerview)
}
