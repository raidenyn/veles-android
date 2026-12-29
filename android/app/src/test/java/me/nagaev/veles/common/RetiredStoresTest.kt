package me.nagaev.veles.common

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import io.mockk.mockk
import me.nagaev.veles.testing.viewmodel.TestViewModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class RetiredStoresTest {
    private val app = ApplicationProvider.getApplicationContext<Application>()
    private val store = File(app.dataDir, "shared_prefs/test_input_preferences.xml")

    private fun viewModel() = TestViewModel(app, mockk(relaxed = true), mockk(relaxed = true), TestResultFlow())

    @Test
    fun typedTestTextReachesNoFile() {
        viewModel().onTextChanged("bank")

        val holding = app.dataDir.walk().filter { it.isFile && "bank" in it.readText() }.toList()
        assertEquals(emptyList<File>(), holding)
        assertFalse("bank" in viewModel().uiState.value.inputText)
    }

    @Test
    fun theStoredTextOfAnEarlierVersionIsDeleted() {
        app.getSharedPreferences("test_input_preferences", Context.MODE_PRIVATE)
            .edit().putString("test_input_text", "bank").commit()
        assertTrue(store.exists())

        deleteRetiredStores(app)
        assertFalse(store.exists())

        deleteRetiredStores(app)
        assertFalse(store.exists())
    }
}
