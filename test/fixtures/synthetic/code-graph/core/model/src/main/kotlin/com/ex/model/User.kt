package com.ex.model

data class User(val id: UserId, val address: Address) {
    data class Address(val city: String)
}

typealias UserId = String

interface Entity
