import com.android.build.api.artifact.SingleArtifact
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.result.ResolvedComponentResult
import org.gradle.api.artifacts.result.ResolvedDependencyResult
import org.gradle.api.artifacts.result.UnresolvedDependencyResult
import java.io.File
import java.util.zip.ZipFile
import javax.xml.parsers.DocumentBuilderFactory

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.androidgitversion)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    alias(libs.plugins.protobuf)
    alias(libs.plugins.detekt)
}

androidGitVersion {
    prefix = "android-v"
    codeFormat = "MMNNPP"
}

detekt {
    buildUponDefaultConfig = true
    // The detekt configuration is owned by the Android build root (android/config/detekt/).
    config.setFrom(layout.settingsDirectory.dir("config/detekt/detekt.yml").asFile)
}

// Inputs owned by the repository root are published by the Android root build
// (android/build.gradle.kts), so the `../` path arithmetic lives in one file.
val protocolV1Dir = rootProject.extra["protocolV1Dir"] as File
val protocolConformanceDir = rootProject.extra["protocolConformanceDir"] as File
val lockedPhoneRun = rootProject.extra["lockedPhoneRun"] as File
// The Android NDK version is defined once, in rust/ndk-version, and shared with the Rust
// build (rustJni resolves the same version from its own file).
val rustNdkVersion = rootProject.extra["ndkVersion"] as String

android {
    namespace = "me.nagaev.veles"
    compileSdk = 35
    buildToolsVersion = "36.0.0"
    ndkVersion = rustNdkVersion

    defaultConfig {
        applicationId = "me.nagaev.veles"
        minSdk = 33
        targetSdk = 35
        versionCode = maxOf(androidGitVersion.code(), 1)
        versionName = androidGitVersion.name()

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        ndk {
            abiFilters += setOf("arm64-v8a", "armeabi-v7a", "x86_64")
        }
    }

    // Play "dependency metadata" is encrypted with a Google key and makes the
    // APK inherently non-reproducible; F-Droid also requires it disabled.
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }

    val releaseKeystore = System.getenv("VELES_KEYSTORE_FILE")
    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("VELES_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("VELES_KEY_ALIAS")
                keyPassword = System.getenv("VELES_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            signingConfig = signingConfigs.findByName("release")
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    kotlin {
        compilerOptions {
            jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21
        }
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    androidResources {
        localeFilters += listOf("en")
    }
    // The JNI libraries are a Rust build product (repository-root build/rust/jniLibs, staged by
    // the included :rustJni task), not an app build output.
    sourceSets.getByName("main").jniLibs.srcDir(
        layout.settingsDirectory.dir("../build/rust/jniLibs").asFile,
    )
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
            merges += "META-INF/LICENSE.md"
            merges += "META-INF/LICENSE-notice.md"
        }
    }
    lint {
        baseline = file("lint-baseline.xml")
        abortOnError = true
        warningsAsErrors = false
    }
    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.isReturnDefaultValues = true
    }
}

// OTP-02 Plan Task 6 — the JVM protocol fixture consumer reads the SAME
// `protocol/v1/` fixture files the Node/Rust/TypeScript consumers read. The
// unit-test source set maps that shared root as an extra test-resource
// directory instead of checking in a second, copied fixture truth.
android.sourceSets.getByName("test").resources.srcDir(protocolV1Dir)
android.sourceSets.getByName("testDebug").resources.srcDir(protocolV1Dir)
// OTP-09 Task 10: the scenario inventory is owned by the `protocol` component and
// read from the shared tree, never copied into the app.
android.sourceSets.getByName("test").resources.srcDir(protocolConformanceDir)
android.sourceSets.getByName("testDebug").resources.srcDir(protocolConformanceDir)
android.sourceSets.getByName("androidTest").assets.srcDir(protocolV1Dir)

// Focused JVM consumer task for the `protocolCheck` aggregate: runs only
// me.nagaev.veles.protocol.ProtocolFixturesTest instead of the whole unit-test
// suite, reusing the full testDebugUnitTest classpath (incl. resources).
afterEvaluate {
    val unitTest = tasks.getByName<Test>("testDebugUnitTest")
    // TransportBoundaryTest reads these sources; release-only ones would otherwise not re-run it.
    unitTest.inputs.dir("src/main/java").withPropertyName("boundaryMainSources").withPathSensitivity(PathSensitivity.RELATIVE)
    unitTest.inputs.dir("src/release/java").withPropertyName("boundaryReleaseSources").withPathSensitivity(PathSensitivity.RELATIVE)
    // LockedPhoneTest replays this record.
    unitTest.inputs.file(lockedPhoneRun).withPropertyName("lockedPhoneRun").withPathSensitivity(PathSensitivity.NONE)
    unitTest.systemProperty("veles.lockedPhoneRun", lockedPhoneRun.absolutePath)
    // OTP-10 D1: the real Rust core is a host-JVM cdylib built by `rustHostJni`;
    // its directory goes on java.library.path so VelesCrypto's
    // System.loadLibrary("veles_crypto") resolves in JVM tests. Robolectric tests
    // never initialize VelesCrypto (one library per class loader), so the path is
    // inert for them. The library is a Rust build product under the repository
    // root build/, staged by the included :rustHostJni task.
    val hostJniDir = layout.settingsDirectory.dir("../build/rust/host-jni").asFile
    unitTest.dependsOn(gradle.includedBuild("rust").task(":rustHostJni"))
    unitTest.systemProperty("java.library.path", hostJniDir.absolutePath)
    tasks.register<Test>("protocolJvmTest") {
        group = "verification"
        description = "Runs the focused OTP-02 protocol fixture consumer on the JVM."
        dependsOn(gradle.includedBuild("rust").task(":rustHostJni"))
        systemProperty("java.library.path", hostJniDir.absolutePath)
        // `classpath` and `testClassesDirs` are the unit-test task's file collections: they carry
        // the compilation dependencies themselves. Resolving `unitTest.taskDependencies` here
        // would resolve the AGP configurations while the root build's included-build dependency
        // graph is being created ("configuration ... attempted without an exclusive lock").
        classpath = unitTest.classpath
        testClassesDirs = unitTest.testClassesDirs
        filter {
            includeTestsMatching("me.nagaev.veles.protocol.ProtocolFixturesTest")
        }
    }

    // OTP-09 Task 10: `sessionLoopbackCheck` runs the TypeScript client against the real
    // Kotlin phone engine in a child JVM. This task only publishes the unit-test JVM
    // classpath; it compiles the same source sets `protocolJvmTest` depends on. `inputs.files`
    // carries the classpath's task dependencies (see the comment above).
    tasks.register("sessionLoopbackClasspath") {
        group = "verification"
        description = "Writes the JVM unit-test classpath used by the cross-endpoint session loopback."
        val output = layout.buildDirectory.file("session-loopback/classpath.txt")
        inputs.files(unitTest.classpath).withPropertyName("unitTestClasspath")
        outputs.file(output)
        doLast {
            val file = output.get().asFile
            file.parentFile.mkdirs()
            file.writeText(unitTest.classpath.asPath)
        }
    }
}

// OTP-09 D5 release guard: the minified release APK must not carry any debug
// hook class, receiver or synthetic probe string. Debug-only sources live under
// app/src/debug and the debug application handler never enters a release build;
// this task proves it against the actual R8 output in both UTF-8 and UTF-16LE.
val releaseHookForbidden = listOf(
    "me/nagaev/veles/debugprobe",
    "VelesProbe",
    "Veles synthetic",
    "me.nagaev.veles.debug.",
    // OTP-12 Gate B: lint requires the platform wake-lock `prefix:tag` form, so the scheduler's
    // tag is outside the dotted prefix and is named here (and in GateBCommandsTest).
    "me.nagaev.veles.debug:GateBPush",
    "INJECT_PEER",
    "REVOKE_PEER",
    // The reply of the debug switch that shortens the lifetime of new codes.
    "VelesLifetime",
    // OTP-10 D5 debug pairing surface: the package path survives R8 renaming in the DEX
    // descriptor, and the action/screen strings survive in the manifest and resources.
    "me/nagaev/veles/debugpairing",
    "me.nagaev.veles.debugpairing.START",
    "me.nagaev.veles.debugpairing.CANCEL",
    "VelesPairingDebug",
    "Veles pairing debug",
    "Pairing code",
    "Start pairing window",
    "Cancel pairing window",
    "Clear incomplete record",
    "Peer installation id",
    "Record cleared",
    "Clear failed or refused",
    "Pairing id:",
    "Pairing fingerprint",
    "Start Bluetooth sharing first",
    // OTP-11 D9 debug peer-management surface: the peer list, its actions, the confirmed
    // endpoint-wide reset and the one trust status. Same rule as above: every value of every
    // new `pairing_debug_*` string is named here, and `ReleaseGuardStringsTest` keeps the two
    // lists in sync.
    "Pairing peers",
    "Peer fingerprint: %1\$s",
    "Peer connected",
    "Peer disconnected",
    "Revoke peer",
    "Mutual remove",
    "Peer revoked",
    "Revoke failed: trust store unavailable",
    "Peer removed on both devices",
    "No open full session: only local removal is possible. Nothing was deleted.",
    "No response: the other device may keep its record",
    "Mutual remove failed",
    "Reset identity",
    "Reset is destructive: it deletes every trust record and the phone identity.",
    "Confirm reset",
    "Cancel reset",
    "Identity reset; pairing again creates new trust",
    "Reset failed",
    "Nothing deleted: confirm the destructive reset first",
    "Trust status: %1\$s",
    "Trust OK",
    "Re-pair required",
    "Peers unavailable: trust store unreadable",
    "No trusted peers",
    "Sharing service is not running; the coordinator is unavailable",
)

/** First byte offset of [needle] in this array, or -1. */
fun indexOfBytes(haystack: ByteArray, needle: ByteArray): Int {
    if (needle.isEmpty() || haystack.size < needle.size) return -1
    outer@ for (start in 0..(haystack.size - needle.size)) {
        for (index in needle.indices) {
            if (haystack[start + index] != needle[index]) continue@outer
        }
        return start
    }
    return -1
}

// Every permission the merged release manifest may request (#120 M7). The first block is the
// application's own; the second is merged in by AndroidX libraries. A scan, location or internet
// permission is a finding, never a list entry.
val releasePermissions = listOf(
    "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.BLUETOOTH_CONNECT",
    "android.permission.BLUETOOTH_ADVERTISE",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE",
    "android.permission.REQUEST_COMPANION_PROFILE_WATCH",
    "android.permission.RECEIVE_SENSITIVE_NOTIFICATIONS",
    "me.nagaev.veles.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
)

/** Compares the merged release manifest with the exact permission set and the sharing service contract. */
abstract class ReleasePermissionGuard : DefaultTask() {
    @get:InputFile
    @get:PathSensitive(PathSensitivity.NONE)
    abstract val manifest: RegularFileProperty

    @get:Input
    abstract val expectedPermissions: SetProperty<String>

    @TaskAction
    fun check() {
        val factory = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        val document = factory.newDocumentBuilder().parse(manifest.get().asFile)
        fun elements(tag: String): List<org.w3c.dom.Element> {
            val nodes = document.getElementsByTagName(tag)
            return (0 until nodes.length).map { nodes.item(it) as org.w3c.dom.Element }
        }
        val android = "http://schemas.android.com/apk/res/android"
        fun org.w3c.dom.Element.android(name: String) = getAttributeNS(android, name)

        val problems = mutableListOf<String>()
        val actual = (elements("uses-permission") + elements("uses-permission-sdk-23"))
            .map { it.android("name") }.toSet()
        val expected = expectedPermissions.get()
        (actual - expected).sorted().forEach { problems += "unexpected permission $it" }
        (expected - actual).sorted().forEach { problems += "missing permission $it" }

        val services = elements("service")
        val sharing = services.singleOrNull { it.android("name") == SHARING_SERVICE }
        if (sharing == null) {
            problems += "missing service $SHARING_SERVICE"
        } else {
            if (sharing.android("exported") != "false") {
                problems += "$SHARING_SERVICE: exported must be false, not '${sharing.android("exported")}'"
            }
            if (sharing.android("foregroundServiceType") != "connectedDevice") {
                problems += "$SHARING_SERVICE: foregroundServiceType must be connectedDevice, " +
                    "not '${sharing.android("foregroundServiceType")}'"
            }
        }
        services.filter { it !== sharing && it.android("foregroundServiceType").isNotEmpty() }.forEach {
            problems += "${it.android("name")}: only $SHARING_SERVICE may declare a foregroundServiceType"
        }

        if (problems.isNotEmpty()) {
            throw GradleException(
                "releasePermissionGuard: the merged release manifest differs from the recorded contract:\n" +
                    problems.joinToString("\n") { "  - $it" },
            )
        }
        logger.lifecycle("releasePermissionGuard: ${actual.size} permissions and the sharing service match")
    }

    private companion object {
        const val SHARING_SERVICE = "me.nagaev.veles.sharing.SharingService"
    }
}

val releasePermissionGuard = tasks.register<ReleasePermissionGuard>("releasePermissionGuard") {
    group = "verification"
    description = "Fails when the merged release manifest's permissions or sharing service changed."
    expectedPermissions.set(releasePermissions)
}

androidComponents {
    onVariants(selector().withBuildType("release")) { variant ->
        releasePermissionGuard.configure {
            manifest.set(variant.artifacts.get(SingleArtifact.MERGED_MANIFEST))
        }
    }
}

tasks.register("releaseHookGuard") {
    group = "verification"
    description = "Fails when the minified release APK contains a debug hook class, receiver or probe string."
    dependsOn(":app:assembleRelease", releasePermissionGuard)
    doLast {
        val apkDir = layout.buildDirectory.dir("outputs/apk/release").get().asFile
        val apks = apkDir.listFiles { file -> file.isFile && file.extension == "apk" }
            .orEmpty()
            .sortedBy { it.name }
        check(apks.isNotEmpty()) {
            "releaseHookGuard: no release APK under ${apkDir.path}; run :app:assembleRelease"
        }
        val encodings = listOf(Charsets.UTF_8, Charsets.UTF_16LE)
        apks.forEach { apk ->
            ZipFile(apk).use { zip ->
                val entries = zip.entries().asSequence()
                    .filter { entry ->
                        !entry.isDirectory && (
                            entry.name == "AndroidManifest.xml" ||
                                entry.name == "resources.arsc" ||
                                (entry.name.startsWith("classes") && entry.name.endsWith(".dex"))
                            )
                    }
                    .toList()
                check(entries.isNotEmpty()) {
                    "releaseHookGuard: ${apk.name} has no DEX, manifest or resources.arsc entries"
                }
                entries.forEach { entry ->
                    val bytes = zip.getInputStream(entry).use { it.readBytes() }
                    releaseHookForbidden.forEach { needle ->
                        encodings.forEach { charset ->
                            val offset = indexOfBytes(bytes, needle.toByteArray(charset))
                            if (offset >= 0) {
                                throw GradleException(
                                    "releaseHookGuard: ${apk.name}!${entry.name} contains forbidden " +
                                        "release string '$needle' (${charset.name()}, byte $offset)",
                                )
                            }
                        }
                    }
                }
            }
        }
        logger.lifecycle(
            "releaseHookGuard: ${apks.joinToString { it.name }} contain no debug hook classes, " +
                "receivers or probe strings",
        )
    }
}

tasks.matching { it.name.matches(Regex("merge.*JniLibFolders")) }.configureEach {
    dependsOn(gradle.includedBuild("rust").task(":rustJni"))
}

// The CycloneDX list of what a release ships from Maven, with the licences that the POMs declare.
// verify/check-android-licenses.mjs judges it in the supply-chain run.
fun childElement(parent: org.w3c.dom.Element, tag: String): org.w3c.dom.Element? =
    (0 until parent.childNodes.length)
        .map { parent.childNodes.item(it) }
        .filterIsInstance<org.w3c.dom.Element>()
        .firstOrNull { it.tagName == tag }

fun childText(parent: org.w3c.dom.Element, tag: String): String? = childElement(parent, tag)?.textContent?.trim()

fun pomOf(coordinates: String): org.w3c.dom.Element {
    val pom = configurations.detachedConfiguration(dependencies.create("$coordinates@pom")).singleFile
    // A POM comes from a repository: no DTD, so nothing outside the file is read.
    val factory = DocumentBuilderFactory.newInstance()
    factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
    return factory.newDocumentBuilder().parse(pom).documentElement
}

/** The licences of the POM, or of the nearest parent POM that declares some. */
fun licencesOf(coordinates: String): List<Map<String, Any>> {
    val pom = pomOf(coordinates)
    val declared = childElement(pom, "licenses")?.getElementsByTagName("license")
    if (declared != null && declared.length > 0) {
        return (0 until declared.length).map { index ->
            val licence = declared.item(index) as org.w3c.dom.Element
            val fields = listOf("name", "url").mapNotNull { tag -> childText(licence, tag)?.let { tag to it } }
            mapOf("license" to fields.toMap())
        }
    }
    val parent = childElement(pom, "parent") ?: return emptyList()
    return licencesOf(listOf("groupId", "artifactId", "version").joinToString(":") { childText(parent, it).orEmpty() })
}

fun mavenPurl(id: ModuleComponentIdentifier) = "pkg:maven/${id.group}/${id.module}@${id.version}"

fun dependsOn(component: ResolvedComponentResult): List<String> =
    component.dependencies
        .filterIsInstance<ResolvedDependencyResult>()
        .mapNotNull { it.selected.id as? ModuleComponentIdentifier }
        .map(::mavenPurl)
        .distinct()
        .sorted()

tasks.register("releaseSbom") {
    group = "verification"
    description = "Writes build/sbom/android.cdx.json from releaseRuntimeClasspath."
    val output = layout.settingsDirectory.file("../build/sbom/android.cdx.json").asFile
    doLast {
        val graph = configurations.getByName("releaseRuntimeClasspath").incoming.resolutionResult
        val unresolved = graph.allDependencies.filterIsInstance<UnresolvedDependencyResult>()
        check(unresolved.isEmpty()) { "releaseSbom: unresolved: ${unresolved.joinToString { it.attempted.displayName }}" }
        val modules = graph.allComponents
            .mapNotNull { component -> (component.id as? ModuleComponentIdentifier)?.let { it to component } }
            .sortedBy { (id, _) -> mavenPurl(id) }
        check(modules.isNotEmpty()) { "releaseSbom: releaseRuntimeClasspath resolved no module" }
        val root = "veles-android"
        val bom = mapOf(
            "bomFormat" to "CycloneDX",
            "specVersion" to "1.5",
            "version" to 1,
            "metadata" to mapOf(
                "component" to mapOf("type" to "application", "name" to root, "version" to "release", "bom-ref" to root),
            ),
            "components" to modules.map { (id, _) ->
                mapOf(
                    "type" to "library",
                    "group" to id.group,
                    "name" to id.module,
                    "version" to id.version,
                    "purl" to mavenPurl(id),
                    "bom-ref" to mavenPurl(id),
                    "licenses" to licencesOf("${id.group}:${id.module}:${id.version}"),
                )
            },
            "dependencies" to listOf(mapOf("ref" to root, "dependsOn" to dependsOn(graph.root))) +
                modules.map { (id, component) -> mapOf("ref" to mavenPurl(id), "dependsOn" to dependsOn(component)) },
        )
        output.parentFile.mkdirs()
        output.writeText(groovy.json.JsonOutput.prettyPrint(groovy.json.JsonOutput.toJson(bom)) + "\n")
    }
}

dependencies {
    val composeBom = platform(libs.androidx.compose.bom)
    implementation(composeBom)
    androidTestImplementation(composeBom)

    implementation(libs.kotlin.stdlib)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    implementation(libs.androidx.compose.animation)
    implementation(libs.androidx.compose.foundation.layout)
    implementation(libs.androidx.compose.material.iconsExtended)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.materialWindow)
    implementation(libs.androidx.compose.runtime.livedata)
    implementation(libs.androidx.compose.ui.tooling.preview)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
    debugImplementation(libs.androidx.compose.ui.tooling)

    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.activity.ktx)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)

    implementation(libs.androidx.lifecycle.viewmodel.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.savedstate)
    implementation(libs.androidx.lifecycle.viewModelCompose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.window)

    implementation(libs.androidx.room.runtime)
    implementation(libs.androidx.room.ktx)
    ksp(libs.androidx.room.compiler)

    implementation(libs.androidx.datastore)
    implementation(libs.protobuf.javalite)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.androidx.hilt.navigation.compose)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.mockk.android)
    testImplementation(libs.mockk.agent)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.junit)
    androidTestImplementation(libs.androidx.test.core)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.androidx.test.espresso.core)
    androidTestImplementation(libs.androidx.test.rules)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.kotlinx.coroutines.test)
    androidTestImplementation(libs.androidx.compose.ui.test)
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    androidTestImplementation(libs.mockk.android)
    androidTestImplementation(libs.mockk.agent)
    testImplementation(kotlin("test"))
}

protobuf {
    protoc { artifact = "com.google.protobuf:protoc:4.29.3" }
    generateProtoTasks {
        all().configureEach {
            builtins {
                create("java") { option("lite") }
            }
        }
    }
}

tasks.matching { it.name == "preBuild" }.configureEach {
    dependsOn(":installGitHooks")
}

// The long campaign run multiplies the run counts; without the input Gradle calls it up to date.
tasks.withType<Test>().configureEach {
    inputs.property("velesCampaignRuns", providers.environmentVariable("VELES_CAMPAIGN_RUNS").orElse("1"))
}
