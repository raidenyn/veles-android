package me.nagaev.veles.trust

import me.nagaev.veles.sharing.RemovalResult

/** The coordinator's four user operations, as a surface outside the service holds them. */
interface PeerOperations {
    suspend fun peers(): List<PeerSummary>
    suspend fun revoke(peerId: String)
    suspend fun removeMutually(peerId: String): RemovalResult
    suspend fun reset()
}
