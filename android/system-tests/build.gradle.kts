// Tests of what Android does to the app from outside: a force-stop, an ended process, a revoked permission
// and the lock screen. The tests of :app run inside the app's process and would end with it, so these
// instrument their own APK and drive the installed debug app with the shell rights of UiAutomation.
plugins {
    alias(libs.plugins.android.test)
    alias(libs.plugins.detekt)
}

detekt {
    buildUponDefaultConfig = true
    config.setFrom(layout.settingsDirectory.dir("config/detekt/detekt.yml").asFile)
}

android {
    namespace = "me.nagaev.veles.system"
    compileSdk = 35
    buildToolsVersion = "36.0.0"
    targetProjectPath = ":app"
    experimentalProperties["android.experimental.self-instrumenting"] = true

    defaultConfig {
        minSdk = 33
        targetSdk = 35
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
}

dependencies {
    implementation(libs.junit)
    implementation(libs.androidx.test.core)
    implementation(libs.androidx.test.runner)
    implementation(libs.androidx.test.ext.junit)
    implementation(libs.kotlinx.coroutines.android)
}

// Both modules use the one emulator and install the same app.
tasks.matching { it.name == "connectedDebugAndroidTest" }.configureEach { mustRunAfter(":app:connectedDebugAndroidTest") }
