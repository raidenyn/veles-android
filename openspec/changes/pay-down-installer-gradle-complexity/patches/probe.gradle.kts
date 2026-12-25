
// ---- comparison probe: appended to a scratch copy of build.gradle.kts by compare-graph.sh ----
// Prints everything a producer task would do on the simulated system: its wiring, inputs and outputs,
// and the command line and environment after its own doFirst/doLast actions ran against fake outputs.
tasks.register("probeInstallerGraph") {
    doLast {
        val root = layout.projectDirectory.asFile
        val out = StringBuilder()
        val base = System.getenv()
        fun names(tasks: Set<Task>) = tasks.map { it.path }.sorted()
        fun fakes() {
            val target = root.resolve("build/native-bridge/installer/target")
            for (tree in listOf("release-production-a", "release-production-b", "release-fixture-a", "release-fixture-b", "debug-fixture-a")) {
                for (kind in listOf("installer", "installer-embedded", "host")) {
                    for (triple in listOf("x86_64-pc-windows-msvc", "aarch64-apple-darwin")) {
                        val dir = target.resolve("$tree/$kind/$triple/${tree.substringBefore('-')}")
                        dir.mkdirs()
                        for (stem in listOf("veles-bridge-maintenance", "veles-bridge-cleanup", "veles-native-host", "decoy")) {
                            for (suffix in listOf("", ".exe", ".pdb")) dir.resolve(stem + suffix).writeText("$kind $stem$suffix")
                        }
                    }
                }
                target.resolve("$tree/frontend/x").mkdirs()
                target.resolve("$tree/frontend/x/VelesBridgeInstaller").writeText("frontend")
                val slot = tree.split("-").let { "${it[0]}/${it[1]}/${it[2]}" }
                val uninstall = root.resolve("build/native-bridge/installer/slots/$slot/uninstall")
                uninstall.mkdirs()
                uninstall.resolve("uninstall.exe").writeText("uninstall")
            }
        }
        fun attempt(label: String, read: () -> Any?) {
            out.append("  $label: ").append(runCatching { read() }.getOrElse { "FAILS ${it.message}" }).append('\n')
        }
        fun state(label: String, task: Task) {
            if (task !is Exec) return
            attempt("$label.workingDir") { task.workingDir }
            attempt("$label.commandLine") { task.commandLine }
            attempt("$label.environment") {
                val environment = task.environment.mapValues { it.value.toString() }
                "set " + environment.filter { base[it.key] != it.value }.toSortedMap() + " removed " + (base.keys - environment.keys).sorted()
            }
        }
        val producers = tasks.names.filter { Regex("bridgeInstaller(Unsigned|PackageFixture|Debug).*").matches(it) }.sorted()
        for (name in producers) {
            fakes()
            val task = tasks.getByName(name)
            out.append("$name\n")
            attempt("type") { task.javaClass.name.removeSuffix("_Decorated") }
            attempt("group") { task.group }
            attempt("description") { task.description }
            attempt("enabled") { task.enabled }
            attempt("dependsOn") { names(task.taskDependencies.getDependencies(task).toSet()) }
            attempt("mustRunAfter") { names(task.mustRunAfter.getDependencies(task).toSet()) }
            attempt("shouldRunAfter") { names(task.shouldRunAfter.getDependencies(task).toSet()) }
            attempt("finalizedBy") { names(task.finalizedBy.getDependencies(task).toSet()) }
            attempt("inputs.properties") { task.inputs.properties.toSortedMap() }
            attempt("inputs.files") { task.inputs.files.files.sorted() }
            attempt("outputs.files") { task.outputs.files.files.sorted() }
            attempt("upToDate") { (task.outputs as org.gradle.api.internal.TaskOutputsInternal).upToDateSpec.isSatisfiedBy(task as org.gradle.api.internal.TaskInternal) }
            if (task is Sync) {
                attempt("destinationDir") { task.destinationDir }
                attempt("source") { task.source.files.sorted() }
            }
            state("before", task)
            val built = root.resolve("build/native-bridge/installer")
            fun files() = built.walkTopDown().filter { it.isFile }.map { it.path + "=" + it.readText().hashCode() }.sorted().toList()
            fun runOwnActions() {
                for (action in task.actions.toList()) {
                    if (action.javaClass.name.contains("StandardTaskAction") || action.javaClass.name.contains("IncrementalTaskAction")) {
                        out.append("  [task action]\n")
                    } else {
                        attempt("action") { action.execute(task); "ran" }
                    }
                }
            }
            runOwnActions()
            state("after", task)
            attempt("tree") { files() }
            if (name.endsWith("Symbols")) {
                val target = built.resolve("target/debug-fixture-a")
                target.walkTopDown().filter { it.name.startsWith("veles-bridge-cleanup") }.forEach { it.delete() }
                out.append("  -- without the cleanup image\n")
                runOwnActions()
                attempt("tree") { files() }
                target.walkTopDown().filter { it.name.startsWith("veles-native-host") }.forEach { it.writeText("broken") }
                out.append("  -- dsymutil fails for the host\n")
                runOwnActions()
                attempt("tree") { files() }
                target.deleteRecursively()
                out.append("  -- no image at all\n")
                runOwnActions()
                attempt("tree") { files() }
            }
        }
        root.resolve("build/probe.txt").writeText(out.toString())
    }
}
