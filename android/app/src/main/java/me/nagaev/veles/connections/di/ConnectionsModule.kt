package me.nagaev.veles.connections.di

import android.content.Context
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import me.nagaev.veles.common.di.ApplicationScope
import me.nagaev.veles.sharing.AndroidDesktopSharing
import me.nagaev.veles.sharing.DesktopSharing
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object ConnectionsModule {
    @Provides
    @Singleton
    fun provideDesktopSharing(
        @ApplicationContext context: Context,
        @ApplicationScope scope: CoroutineScope,
    ): DesktopSharing = AndroidDesktopSharing(context, scope)
}
