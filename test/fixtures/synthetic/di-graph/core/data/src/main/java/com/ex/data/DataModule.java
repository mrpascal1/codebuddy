package com.ex.data;

import dagger.Binds;
import dagger.Module;
import dagger.hilt.InstallIn;
import dagger.hilt.components.SingletonComponent;

@Module
@InstallIn(SingletonComponent.class)
public abstract class DataModule {
    @Binds
    abstract UserRepository bindUserRepository(DefaultUserRepository impl);
}
