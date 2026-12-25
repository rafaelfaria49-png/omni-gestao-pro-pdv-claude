import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

/**
 * Assinatura de release fora do repositório: caminho em GM_ANDROID_KEYSTORE_PROPS
 * (ou keystore.properties local, ignorado pelo git) com storeFile/storePassword/keyAlias/keyPassword.
 * Sem esse arquivo, só o debug é gerado.
 */
val keystoreProps = Properties().apply {
    val path = System.getenv("GM_ANDROID_KEYSTORE_PROPS") ?: rootProject.file("keystore.properties").path
    val f = file(path)
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "tech.omnigestaopro.money"
    compileSdk = 35

    defaultConfig {
        applicationId = "tech.omnigestaopro.money"
        minSdk = 26
        targetSdk = 35
        versionCode = 4
        versionName = "1.2.0"
        // Servidor oficial. O app recusa qualquer outro host (inclusive vindo de QR Code).
        buildConfigField("String", "SERVER_URL", "\"https://app.omnigestaopro.tech\"")
        buildConfigField("String", "ALLOWED_HOSTS", "\"app.omnigestaopro.tech\"")
        // Só o tipo staging envia o basic auth do ambiente (digitado pelo usuário, nunca embutido no APK).
        buildConfigField("boolean", "STAGING_BASIC", "false")
        manifestPlaceholders["appLabel"] = "Gestor Money"
        // O leitor de comprovantes tem código nativo: só celulares reais (o emulador entra no debug).
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = file(keystoreProps.getProperty("storeFile"))
                storePassword = keystoreProps.getProperty("storePassword")
                keyAlias = keystoreProps.getProperty("keyAlias")
                keyPassword = keystoreProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        debug {
            ndk { abiFilters += "x86_64" }
            applicationIdSuffix = ".debug"
            // Testes no emulador contra servidor local: ./gradlew assembleDebug -PgmServer=http://10.0.2.2:PORTA
            (project.findProperty("gmServer") as String?)?.let { buildConfigField("String", "SERVER_URL", "\"$it\"") }
            // Debug também aceita o emulador falando com o dev server local (10.0.2.2) — nunca em release.
            buildConfigField("String", "ALLOWED_HOSTS", "\"app.omnigestaopro.tech,10.0.2.2,localhost\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
        // Homologação: mesmo código do release, outro pacote (instala ao lado do oficial) e só o servidor de staging.
        create("staging") {
            initWith(getByName("release"))
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            matchingFallbacks += listOf("release")
            buildConfigField("String", "SERVER_URL", "\"https://staging.omnigestaopro.tech\"")
            buildConfigField("String", "ALLOWED_HOSTS", "\"staging.omnigestaopro.tech\"")
            buildConfigField("boolean", "STAGING_BASIC", "true")
            manifestPlaceholders["appLabel"] = "Gestor Money (staging)"
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    testOptions { unitTests.isReturnDefaultValues = true }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.work:work-runtime:2.9.1")
    // Leitura de comprovantes no aparelho: modelo embutido, sem internet e sem custo por uso.
    implementation("com.google.mlkit:text-recognition:16.0.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
