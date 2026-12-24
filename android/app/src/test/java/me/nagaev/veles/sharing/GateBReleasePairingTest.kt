package me.nagaev.veles.sharing

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import java.io.File

/**
 * A release build must not offer pairing while the Gate B evidence is not accepted. The matrix is
 * the authority; the release session extension is the only place that could open a window.
 */
class GateBReleasePairingTest {
    private val closed = "internal fun attachPairing(pairing: PairingEndpoint, onCancel: () -> Unit) = Unit"

    private fun violation(matrix: String, releaseSource: String): String? {
        val accepted = Json.parseToJsonElement(matrix).jsonObject.getValue("gate_b_accepted").jsonPrimitive.boolean
        if (accepted || releaseSource.contains(closed)) return null
        return "release pairing is open while Gate B is not accepted"
    }

    private fun find(vararg paths: String): String = paths.map(::File).firstOrNull { it.isFile }?.readText()
        ?: throw AssertionError("missing ${paths.last()}")

    private val source = "java/me/nagaev/veles/session/BuildSessionExtensions.kt"

    @Test
    fun `release pairing stays closed until Gate B is accepted`() {
        val matrix = find("../../docs/gate-b/matrix.json", "../docs/gate-b/matrix.json", "docs/gate-b/matrix.json")
        val release = find("src/release/$source", "app/src/release/$source", "android/app/src/release/$source")

        assertEquals(null, violation(matrix, release))
    }

    @Test
    fun `an open matrix with a changed release source is reported`() {
        val changed = "internal fun attachPairing(pairing: PairingEndpoint, onCancel: () -> Unit) { pairing.open() }"

        assertNotNull(violation("""{"gate_b_accepted": false}""", changed))
        assertEquals(null, violation("""{"gate_b_accepted": true}""", changed))
    }
}
