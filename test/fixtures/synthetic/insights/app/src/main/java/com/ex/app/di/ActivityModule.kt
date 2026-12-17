package com.ex.app.di

import com.ex.app.Logger
import com.ex.app.Screen
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.components.ActivityComponent
import javax.inject.Singleton

@Module
@InstallIn(ActivityComponent::class)
object ActivityModule {
    @Provides
    @Singleton
    fun logger(): Logger = Logger()

    @Provides
    fun screen(): Screen = Screen()
}
