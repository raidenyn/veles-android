package me.nagaev.veles.delivery

import android.os.SystemClock

/** The delivery domain's time: a monotonic clock that includes sleep decides expiry; the wall clock only labels. */
interface DeliveryClock {
    fun elapsedMillis(): Long
    fun epochSeconds(): Long
}

object SystemDeliveryClock : DeliveryClock {
    override fun elapsedMillis(): Long = SystemClock.elapsedRealtime()
    override fun epochSeconds(): Long = System.currentTimeMillis() / 1_000
}
