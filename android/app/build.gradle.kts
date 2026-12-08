import java.io.File
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("com.google.gms.google-services")
    id("org.jetbrains.kotlin.plugin.serialization")
}

val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties().apply {
    if (keystorePropertiesFile.isFile) {
        keystorePropertiesFile.inputStream().use { load(it) }
    }
}

fun signingProp(vararg keys: String): String? {
    for (key in keys) {
        val fromFile = keystoreProperties.getProperty(key)?.trim()?.takeIf { it.isNotEmpty() }
        if (fromFile != null) return fromFile
        val fromGradle = (project.findProperty(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }
        if (fromGradle != null) return fromGradle
        val fromEnv = System.getenv(key)?.trim()?.takeIf { it.isNotEmpty() }
        if (fromEnv != null) return fromEnv
    }
    return null
}

val releaseStorePath = signingProp("DIPKRI_KEYSTORE_FILE", "storeFile")
val releaseStorePassword = signingProp("DIPKRI_KEYSTORE_PASSWORD", "storePassword")
val releaseKeyAlias = signingProp("DIPKRI_KEY_ALIAS", "keyAlias")
val releaseKeyPassword = signingProp("DIPKRI_KEY_PASSWORD", "keyPassword")
val releaseStoreFile = releaseStorePath?.let { path ->
    rootProject.file(path).takeIf { it.isFile }
        ?: file(path).takeIf { it.isFile }
        ?: File(path).takeIf { it.isFile }
}
val hasReleaseSigning = releaseStoreFile != null &&
    releaseStorePassword != null &&
    releaseKeyAlias != null &&
    releaseKeyPassword != null

android {
    namespace = "org.dipkri.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "org.dipkri.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 13
        versionName = "0.4.7"
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = releaseStoreFile
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1,LICENSE,NOTICE}/*"
        }
    }
}

dependencies {
    // AndroidX Core & WebView
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("androidx.activity:activity-ktx:1.9.0")

    // Firebase Auth
    val firebaseBom = platform("com.google.firebase:firebase-bom:33.1.2")
    implementation(firebaseBom)
    implementation("com.google.firebase:firebase-auth-ktx")

    // Android Credential Manager (Google Sign-In) - using stable version compatible with compileSdk 34
    val credentialsVersion = "1.3.0"
    implementation("androidx.credentials:credentials:$credentialsVersion")
    implementation("androidx.credentials:credentials-play-services-auth:$credentialsVersion")
    // Google ID token helper used by Credential Manager's GetGoogleIdOption flow
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.0")

    // Kotlin Coroutines
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.8.1")
}