package com.ex.feature.home

import org.junit.Test

class HomeViewModelTest {
    @Test
    fun loads() {
        HomeViewModel(com.ex.data.UserRepository())
    }
}
