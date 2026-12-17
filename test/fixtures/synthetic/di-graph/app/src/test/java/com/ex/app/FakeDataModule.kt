package com.ex.app

import com.ex.data.DataModule
import com.ex.data.UserRepository
import dagger.Module
import dagger.Provides
import dagger.hilt.components.SingletonComponent
import dagger.hilt.testing.TestInstallIn

@Module
@TestInstallIn(components = [SingletonComponent::class], replaces = [DataModule::class])
object FakeDataModule {
    @Provides
    fun repository(): UserRepository = object : UserRepository {}
}
