package me.nagaev.veles.system

import android.app.UiAutomation
import android.view.accessibility.AccessibilityNodeInfo

// The screen counts as idle after this quiet time, waited for at most this long.
private const val IDLE_MILLIS = 300L
private const val IDLE_BOUND_MILLIS = 5_000L

/** What the phone shows, and the taps of a person. */
internal class Screen(private val ui: UiAutomation) {
    /** Compose answers no search by text, so the tree is walked. */
    private fun nodes(text: String): List<AccessibilityNodeInfo> = generateSequence(listOfNotNull(ui.rootInActiveWindow)) { level ->
        level.flatMap { node -> (0 until node.childCount).mapNotNull(node::getChild) }.ifEmpty { null }
    }.flatten().filter { it.text?.contains(text) == true }.toList()

    fun shows(text: String): Boolean = nodes(text).isNotEmpty()

    /** The text itself, or what holds it, that takes a tap. */
    private fun control(text: String): AccessibilityNodeInfo? {
        val node = nodes(text).firstOrNull()
        return generateSequence(node) { it.parent }.firstOrNull { it.isClickable }
    }

    fun tap(text: String): Boolean = control(text)?.let(::tap) == true

    /** Taps a switch only while it is off. The tree may be an old copy, so the state is read again. */
    fun turnOn(text: String): Boolean {
        val switch = control(text) ?: return false
        return switch.refresh() && !switch.isChecked && tap(switch)
    }

    private fun tap(control: AccessibilityNodeInfo): Boolean {
        val tapped = control.performAction(AccessibilityNodeInfo.ACTION_CLICK)
        // Until the screen shows what the tap did: a second tap would take it back.
        if (tapped) runCatching { ui.waitForIdle(IDLE_MILLIS, IDLE_BOUND_MILLIS) }
        return tapped
    }
}
