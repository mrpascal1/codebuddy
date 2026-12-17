package com.ex.data;

import com.ex.network.Api;
import javax.inject.Inject;
import javax.inject.Singleton;

@Singleton
public class DefaultUserRepository implements UserRepository {
    private final Api api;

    @Inject
    public DefaultUserRepository(Api api) {
        this.api = api;
    }
}
