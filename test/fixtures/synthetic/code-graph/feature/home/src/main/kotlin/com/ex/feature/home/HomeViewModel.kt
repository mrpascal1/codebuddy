package com.ex.feature.home

import androidx.lifecycle.ViewModel
import com.ex.data.UserRepository
import com.ex.model.User
import com.ex.ui.formatDate as fmt
import kotlinx.coroutines.flow.*

class HomeViewModel(private val repo: UserRepository) : ViewModel() {
    val state: StateFlow<List<User.Address>> = MutableStateFlow(emptyList())
    fun title(): Int = R.string.title
    fun when_(t: Long) = fmt(t)
}
