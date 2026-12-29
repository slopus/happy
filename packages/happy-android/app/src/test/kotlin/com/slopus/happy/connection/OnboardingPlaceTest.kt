package com.slopus.happy.connection

import com.slopus.happy.connection.OnboardingPlace.Computer
import com.slopus.happy.connection.OnboardingPlace.First
import com.slopus.happy.connection.OnboardingPlace.Servers
import org.junit.Assert.assertEquals
import org.junit.Test

/** The one rule of where someone with nothing open belongs: each account's servers, null for a list that couldn't be read. */
class OnboardingPlaceTest {
    @Test fun eachStandingHasOnePlace() {
        for ((servers, place) in listOf(
            emptyList<Int?>() to First,
            listOf(0) to Computer,
            listOf(0, 0) to Computer,
            listOf(1) to Servers,
            listOf(3) to Servers,
            listOf(0, 1) to Servers,
            // It may hold one.
            listOf(null) to Servers,
            listOf(0, null) to Servers,
            listOf(1, null) to Servers,
        )) assertEquals("$servers", place, OnboardingPlace.of(servers))
    }
}
