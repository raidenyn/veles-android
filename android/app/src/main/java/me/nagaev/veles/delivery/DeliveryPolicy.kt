package me.nagaev.veles.delivery

/** When the phone may transfer an OTP. The declaration order is the protocol's `policy` value (OTP2-REC-031). */
enum class DeliveryPolicy {
    UNLOCKED_ONLY,
    DISPLAY_ON,
    ALWAYS,
    ;

    fun allows(state: PhoneState): Boolean = when (this) {
        UNLOCKED_ONLY -> state.interactive && state.unlocked
        DISPLAY_ON -> state.interactive
        ALWAYS -> true
    }
}

data class PhoneState(val interactive: Boolean, val unlocked: Boolean)

fun interface PhoneStateSource {
    fun current(): PhoneState
}
