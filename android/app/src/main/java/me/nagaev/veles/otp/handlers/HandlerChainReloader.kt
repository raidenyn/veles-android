package me.nagaev.veles.otp.handlers

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import me.nagaev.veles.common.VelesLog
import me.nagaev.veles.otp.config.BankConfigValidator
import me.nagaev.veles.otp.config.BankHandlerConfig
import java.util.regex.PatternSyntaxException

class HandlerChainReloader(
    private val configs: Flow<List<BankHandlerConfig>>,
    private val notifier: OtpMessageHandler,
    private val log: VelesLog,
    private val restartBackoffMs: Long = 1000L,
) {
    @Volatile
    var messageHandler: MessageHandler = CompositeMessageHandler(emptyList())
        private set

    internal var job: Job? = null
        private set

    @Suppress("TooGenericExceptionCaught") // resilience boundary: must restart on any flow-level failure
    fun start(scope: CoroutineScope) {
        job?.cancel()
        job = scope.launch {
            var failed = true
            while (isActive && failed) {
                failed = false
                try {
                    configs.collect { list ->
                        messageHandler = CompositeMessageHandler(list.mapNotNull(::handlerFor))
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // Restart on any flow-level failure (e.g. a cursor/DB error during the
                    // invalidation-tracker re-query). CancellationException is rethrown above.
                    failed = true
                    log.d(TAG, "handler reload failed: ${e.javaClass.simpleName}")
                    delay(restartBackoffMs)
                }
            }
        }
    }

    fun stop() {
        job?.cancel()
    }

    /** Null for a config that is not usable: it is skipped, and the other configs still work. */
    private fun handlerFor(config: BankHandlerConfig): MessageHandler? {
        val invalidFields = BankConfigValidator.invalidFields(
            name = config.name,
            otpRegex = config.otpRegex,
            moneyRegex = config.moneyRegex,
            merchantRegex = config.merchantRegex,
        )
        if (invalidFields.isNotEmpty()) {
            log.d(TAG, "skipped a handler config: ${invalidFields.size} invalid fields")
            return null
        }
        return try {
            RegexMessageHandler(
                name = config.name,
                otpRegex = config.otpRegex,
                moneyRegex = config.moneyRegex,
                merchantRegex = config.merchantRegex,
                notifier = notifier,
            )
        } catch (e: PatternSyntaxException) {
            log.d(TAG, "skipped a handler config: ${e.javaClass.simpleName}")
            null
        }
    }

    private companion object {
        const val TAG = "HandlerChainReloader"
    }
}
