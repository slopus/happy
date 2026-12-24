pluginManagement {
    repositories {
        google {
            content {
                includeGroupByRegex("com\\.android.*")
                includeGroupByRegex("com\\.google.*")
                includeGroupByRegex("androidx.*")
            }
        }
        mavenCentral()
        gradlePluginPortal()
    }
}

plugins {
    // Provisions the JDK named by the Java toolchain below when the machine has
    // only a JRE (AGP needs javac and jlink).
    id("org.gradle.toolchains.foojay-resolver-convention") version "1.0.0"
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // tailcat-kotlin has no published artifact; tools/tailcat/build.sh builds its pinned commit here.
        maven(file("vendor/maven")) {
            content { includeGroup("io.tailcat") }
        }
        // LiveKit's audio routing dependency is published through JitPack.
        maven("https://jitpack.io") {
            content { includeModule("com.github.davidliu", "audioswitch") }
        }
    }
}

// A shared build cache over HTTP (Gradle's protocol: GET and PUT of /<key>), beside the local
// one: HAPPY_GRADLE_CACHE_URL, with HAPPY_GRADLE_CACHE_USER and _PASSWORD if it asks. Only a
// build that sets HAPPY_GRADLE_CACHE_PUSH=1 (the warm build box) writes to it.
System.getenv("HAPPY_GRADLE_CACHE_URL")?.takeIf { it.isNotBlank() }?.let { url ->
    buildCache {
        remote<HttpBuildCache> {
            setUrl(url)
            isPush = System.getenv("HAPPY_GRADLE_CACHE_PUSH") == "1"
            isAllowInsecureProtocol = url.startsWith("http://")
            System.getenv("HAPPY_GRADLE_CACHE_USER")?.let { user ->
                credentials {
                    username = user
                    password = System.getenv("HAPPY_GRADLE_CACHE_PASSWORD")
                }
            }
        }
    }
}

rootProject.name = "happy-android"

include(":app")
include(":crypto")
// Product analytics, its own module so it can be taken out whole (analytics/build.gradle.kts).
include(":analytics")
include(":benchmark")
include(":elevenlabs")
project(":elevenlabs").projectDir = file("vendor/elevenlabs")
