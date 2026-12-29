package me.nagaev.veles.pairing.di

import android.content.Context
import android.provider.Settings
import dagger.Module
import dagger.Provides
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import me.nagaev.veles.pairing.PairingAdmission
import me.nagaev.veles.pairing.PairingBudgetStore
import java.io.File
import javax.inject.Singleton

private const val ATTEMPTS_FILE = "pairing-attempts"

@Module
@InstallIn(SingletonComponent::class)
internal object PairingModule {
    /** One admission for the process, so that a restart of sharing does not reset a budget. */
    @Provides
    @Singleton
    fun providePairingAdmission(@ApplicationContext context: Context): PairingAdmission = PairingAdmission(
        log = PairingBudgetStore(File(context.noBackupFilesDir, ATTEMPTS_FILE)) {
            runCatching { Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT) }.getOrNull()
        },
    )
}

/** For the service, which Hilt does not construct. */
@EntryPoint
@InstallIn(SingletonComponent::class)
internal interface PairingAdmissionEntryPoint {
    fun pairingAdmission(): PairingAdmission
}
