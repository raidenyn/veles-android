package me.nagaev.veles.delivery

/** The answer to a request for buffered events. */
sealed interface DeliveryDecision {
    /** Sharing is disabled; nothing is buffered. */
    data object Disabled : DeliveryDecision

    /** The policy forbids delivery in the current phone state. */
    data class Blocked(val policy: DeliveryPolicy, val state: PhoneState) : DeliveryDecision

    /** Delivery is allowed. [events] are oldest first and may be empty. */
    data class Eligible(
        val policy: DeliveryPolicy,
        val state: PhoneState,
        val events: List<LiveOtpEvent>,
    ) : DeliveryDecision
}
