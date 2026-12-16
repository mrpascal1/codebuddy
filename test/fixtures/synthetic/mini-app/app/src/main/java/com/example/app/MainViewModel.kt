package com.example.app

import com.example.data.UserRepository
import javax.inject.Inject

class MainViewModel @Inject constructor(private val repo: UserRepository)
