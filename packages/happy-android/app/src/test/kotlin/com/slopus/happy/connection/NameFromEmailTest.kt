package com.slopus.happy.connection

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A new member with only an email gets a name from it, so signing in to the chat's server never stops on the profile. */
class NameFromEmailTest {
    @Test fun theLocalPartReadAsAName() {
        assertEquals("Sam Lee", nameFromEmail("sam.lee+happy@example.com"))
        assertEquals("Kirill", nameFromEmail("kirill@example.com"))
        assertEquals("Ana Maria Gomez", nameFromEmail("ana_maria-gomez@example.org"))
    }

    @Test fun nothingWithoutAnEmailOrANameInIt() {
        assertNull(nameFromEmail(null))
        assertNull(nameFromEmail(""))
        assertNull(nameFromEmail("+tag@example.com"))
        assertNull(nameFromEmail("..@example.com"))
    }
}
