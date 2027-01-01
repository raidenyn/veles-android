package me.nagaev.veles.common

import android.content.Context

/**
 * Deletes what an earlier version stored and no version stores any more: the text typed on the
 * Test screen, which can be a pasted bank message.
 */
fun deleteRetiredStores(context: Context) {
    context.deleteSharedPreferences("test_input_preferences")
}
