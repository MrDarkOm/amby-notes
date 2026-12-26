import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// The Kotlin half of rustls-platform-verifier (src/tls.rs) ships as a Maven repository inside its
// crate; cargo says where that crate is, so it always matches Cargo.lock.
val rustlsVerifierRepository = providers.exec {
    commandLine(
        "cargo", "metadata", "--format-version", "1", "--locked",
        "--filter-platform", "aarch64-linux-android",
        "--manifest-path", rootProject.file("../../Cargo.toml").path,
    )
}.standardOutput.asText.map { metadata ->
    val packages = (groovy.json.JsonSlurper().parseText(metadata) as Map<*, *>)["packages"] as List<*>
    val crate = packages.map { it as Map<*, *> }
        .single { it["name"] == "rustls-platform-verifier-android" }
    File(crate["manifest_path"] as String).resolveSibling("maven")
}

repositories {
    exclusiveContent {
        forRepository {
            maven {
                url = uri(rustlsVerifierRepository.get())
                metadataSources.artifact()
            }
        }
        filter { includeGroup("rustls") }
    }
}

android {
    compileSdk = 37
    namespace = "local.amby.spike"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "local.amby.spike"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            signingConfig = null
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    implementation("rustls:rustls-platform-verifier:latest.release")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
