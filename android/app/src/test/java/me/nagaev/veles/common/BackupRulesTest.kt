package me.nagaev.veles.common

import org.junit.Assert.assertEquals
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

private val EXCLUDED = setOf("veles_log_config.xml", "sharing.xml")

/** Stores that no code opens any more. Their exclusions stay for phones that still hold one. */
private val RETIRED = setOf("test_input_preferences.xml")

/** Stores that may be backed up, and the trust database, which its `noBackupFilesDir` path keeps out. */
private val APPROVED = setOf(
    "notification_listener_preferences.xml",
    "settings.pb",
    "bank_handler_configs.db",
    "installation-trust.db",
    "pairing-attempts",
)

private val STORE_CALL = Regex(
    """(?<!class )(getSharedPreferences|preferencesDataStore|dataStoreFile|databaseBuilder|PairingBudgetStore)\s*\(""",
)

class BackupRulesTest {
    private val main = File("src/main")

    private fun excludes(file: String, parent: String): Set<String> {
        val document = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(main.resolve("res/xml/$file"))
        val section = document.getElementsByTagName(parent).item(0) as Element
        val nodes = section.getElementsByTagName("exclude")
        return (0 until nodes.length).map { nodes.item(it) as Element }
            .filter { it.getAttribute("domain") == "sharedpref" }
            .map { it.getAttribute("path") }
            .toSet()
    }

    @Test
    fun backupAndTransferExcludeTheSameThreeFiles() {
        assertEquals(EXCLUDED + RETIRED, excludes("backup_rules.xml", "full-backup-content"))
        assertEquals(EXCLUDED + RETIRED, excludes("data_extraction_rules.xml", "cloud-backup"))
        assertEquals(EXCLUDED + RETIRED, excludes("data_extraction_rules.xml", "device-transfer"))
    }

    @Test
    fun everyStoreIsDecided() {
        val found = main.resolve("java").walk().filter { it.extension == "kt" }.flatMap(::stores).toSet()

        assertEquals(EXCLUDED + APPROVED, found)
    }

    /** The file names of the stores a source opens; a name that cannot be resolved fails. */
    private fun stores(source: File): Sequence<String> {
        val text = source.readText()
        return STORE_CALL.findAll(text).map { call ->
            val arguments = arguments(text, call.range.last + 1)
            val function = call.groupValues[1]
            val name = when (function) {
                "databaseBuilder" -> resolve(arguments[2], text)
                "PairingBudgetStore" -> resolve(noBackupName(arguments[0]), text)
                else -> resolve(arguments[0], text)
            }
            if (function == "getSharedPreferences") "$name.xml" else name
        }
    }

    /** The file name of a store that must be kept in the no-backup folder. */
    private fun noBackupName(argument: String): String {
        val file = Regex("""^File\(context\.noBackupFilesDir,\s*(\w+|"[^"]+")\)$""").find(argument)
        return checkNotNull(file) { "not in noBackupFilesDir: $argument" }.groupValues[1]
    }

    /** The top-level arguments of the call whose opening parenthesis ends just before [start]. */
    private fun arguments(text: String, start: Int): List<String> {
        val arguments = mutableListOf(StringBuilder())
        var depth = 0
        var index = start
        while (depth >= 0) {
            val char = text[index++]
            depth += depthChange(char)
            if (char == ',' && depth == 0) {
                arguments += StringBuilder()
            } else if (depth >= 0) {
                arguments.last().append(char)
            }
        }
        return arguments.map { it.toString().trim() }.filter { it.isNotEmpty() }
    }

    private fun depthChange(char: Char) = when (char) {
        '(' -> 1
        ')' -> -1
        else -> 0
    }

    private fun resolve(argument: String, source: String): String {
        val value = argument.substringAfter("name = ")
        Regex("""^"([^"$]+)"$""").find(value)?.let { return it.groupValues[1] }
        Regex("""R\.string\.(\w+)""").find(value)?.let { return string(it.groupValues[1]) }
        val constant = Regex("""\b([A-Z][A-Z_]+)\b""").find(value)?.groupValues?.get(1)
        val declared = constant?.let { Regex("""const val $it\s*=\s*"([^"]+)"""").find(source) }
        return checkNotNull(declared) { "unresolved store name: $argument" }.groupValues[1]
    }

    private fun string(name: String): String {
        val strings = main.resolve("res/values/strings.xml").readText()
        return checkNotNull(Regex("""name="$name"[^>]*>([^<]+)<""").find(strings)) { "no string $name" }.groupValues[1]
    }
}
