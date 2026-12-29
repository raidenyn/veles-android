package me.nagaev.veles.testing.viewmodel

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import me.nagaev.veles.R
import me.nagaev.veles.common.SharedPreferencesLogConfig
import me.nagaev.veles.common.TestResultFlow
import me.nagaev.veles.testing.TestNotificationSender
import javax.inject.Inject

/** The typed text is kept here only: it can be a pasted bank message and never reaches storage. */
@HiltViewModel
class TestViewModel @Inject constructor(
    @ApplicationContext context: Context,
    private val sender: TestNotificationSender,
    private val logConfig: SharedPreferencesLogConfig,
    private val testResultFlow: TestResultFlow,
) : ViewModel() {
    private val _uiState = MutableStateFlow(
        TestState(
            inputText = context.getString(R.string.test_default_notification),
            logRawContent = logConfig.rawContentEnabled,
        ),
    )
    val uiState: StateFlow<TestState> = _uiState

    init {
        viewModelScope.launch(Dispatchers.Unconfined) {
            testResultFlow.current.collect { result ->
                result?.let {
                    _uiState.update { state -> state.copy(lastResult = it) }
                }
            }
        }
    }

    fun onTextChanged(text: String) {
        _uiState.update { it.copy(inputText = text) }
    }

    fun send() {
        sender.post(_uiState.value.inputText)
    }

    fun onLogRawContentToggled(value: Boolean) {
        logConfig.saveRawContentEnabled(value)
        _uiState.update { it.copy(logRawContent = value) }
    }

    override fun onCleared() {
        super.onCleared()
        testResultFlow.current.value = null
    }
}
