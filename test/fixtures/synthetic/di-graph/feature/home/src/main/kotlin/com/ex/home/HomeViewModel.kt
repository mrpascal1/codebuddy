package com.ex.home

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import com.ex.data.UserRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import javax.inject.Inject

@HiltViewModel
class HomeViewModel @Inject constructor(
    private val repository: UserRepository,
    private val savedStateHandle: SavedStateHandle,
) : ViewModel()
