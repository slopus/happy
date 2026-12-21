package com.slopus.happy.autocomplete

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Distinct cursor and query cases from findActiveWord.test.ts. */
class FindActiveWordTest {
    @Test fun recognizesMentionsEmojiAndCommands() {
        assertEquals(ActiveWord("@john", "@john", 6, 5, 5, 11), findActiveWord("Hello @john", TextSelection(11, 11)))
        assertEquals(ActiveWord(":happy", ":happy", 7, 6, 6, 13), findActiveWord("I feel :happy", TextSelection(13, 13)))
        assertEquals(ActiveWord("/help", "/help", 5, 5, 5, 10), findActiveWord("Type /help for info", TextSelection(10, 10)))
        assertEquals(ActiveWord("@", "@", 6, 1, 1, 7), findActiveWord("Hello @", TextSelection(7, 7)))
        assertEquals(ActiveWord("@very_long_username_here", "@very_long_username_here", 6, 24, 24, 30), findActiveWord("Hello @very_long_username_here", TextSelection(30, 30)))
    }

    @Test fun stopsAtSpacesNewlinesAndPunctuation() {
        assertEquals(ActiveWord("@user", "@user", 0, 5, 5, 5), findActiveWord("@user hello", TextSelection(5, 5)))
        assertEquals(ActiveWord("@user", "@user", 6, 5, 5, 11), findActiveWord("Hello @user", TextSelection(11, 11)))
        assertEquals(ActiveWord("@user", "@user", 6, 5, 5, 11), findActiveWord("Hello\n@user", TextSelection(11, 11)))
        assertEquals(ActiveWord("@user", "@user", 7, 5, 5, 12), findActiveWord("Hello  @user", TextSelection(12, 12)))
        assertEquals(ActiveWord("@user", "@user", 5, 5, 5, 10), findActiveWord("text @user name", TextSelection(10, 10)))
        assertEquals(ActiveWord("@user", "@user", 4, 5, 5, 9), findActiveWord("Hi, @user", TextSelection(9, 9)))
        assertEquals(ActiveWord("@user", "@user", 5, 5, 5, 10), findActiveWord("text;@user", TextSelection(10, 10)))
        assertEquals(ActiveWord("@user", "@user", 1, 5, 5, 6), findActiveWord("(@user)", TextSelection(6, 6)))
        assertEquals(ActiveWord("@user", "@user", 1, 5, 5, 6), findActiveWord("[@user]", TextSelection(6, 6)))
        assertEquals(ActiveWord("@user", "@user", 1, 5, 5, 6), findActiveWord("{@user}", TextSelection(6, 6)))
        assertEquals(ActiveWord("@user", "@user", 1, 5, 5, 6), findActiveWord("<@user>", TextSelection(6, 6)))
    }

    @Test fun ignoresSelectionsAndTextWithoutAPrefixAtTheBoundary() {
        assertNull(findActiveWord("email@domain.com", TextSelection(16, 16)))
        assertNull(findActiveWord("@user", TextSelection(0, 0)))
        assertNull(findActiveWord("Hello @user", TextSelection(6, 11)))
        assertNull(findActiveWord("", TextSelection(0, 0)))
        assertNull(findActiveWord("Hello world", TextSelection(8, 8)))
    }

    @Test fun honorsTheProvidedPrefixes() {
        assertEquals(ActiveWord("#important", "#important", 8, 10, 10, 18), findActiveWord("This is #important", TextSelection(18, 18), listOf('@', ':', '/', '#')))
        assertNull(findActiveWord("Hello \$user", TextSelection(11, 11)))
        assertEquals(ActiveWord("\$user", "\$user", 6, 5, 5, 11), findActiveWord("Hello \$user", TextSelection(11, 11), listOf('$')))
        assertEquals(ActiveWord("\$user", "\$user", 6, 5, 5, 11), findActiveWord("Hello \$user", TextSelection(11, 11), listOf('$', '%')))
        assertEquals(ActiveWord("%task", "%task", 6, 5, 5, 11), findActiveWord("Hello %task", TextSelection(11, 11), listOf('$', '%')))
    }

    @Test fun returnsBothTheFullWordAndThePartBeforeTheCursor() {
        assertEquals(ActiveWord("@username", "@use", 6, 9, 4, 15), findActiveWord("Hello @username!", TextSelection(10, 10)))
        assertEquals(ActiveWord("@username", "@use", 6, 9, 4, 15), findActiveWord("Hello @username", TextSelection(10, 10)))
        assertEquals(ActiveWord("@mention", "@m", 5, 8, 2, 13), findActiveWord("Type @mention here", TextSelection(7, 7)))
        assertEquals(ActiveWord("@mention", "@ment", 5, 8, 5, 13), findActiveWord("Type @mention here", TextSelection(10, 10)))
        assertEquals(ActiveWord("@user", "@us", 6, 5, 3, 11), findActiveWord("Hello @user, welcome", TextSelection(9, 9)))
        assertEquals(ActiveWord(":smile", ":smi", 4, 6, 4, 10), findActiveWord("Use :smile face", TextSelection(8, 8)))
    }

    @Test fun distinguishesMultipleWordsOnOneLine() {
        assertEquals(ActiveWord("@john", "@john", 4, 5, 5, 9), findActiveWord("Hey @john, use :smile: and /help", TextSelection(9, 9)))
        assertEquals(ActiveWord(":smile:", ":smile:", 15, 7, 7, 22), findActiveWord("Hey @john, use :smile: and /help", TextSelection(22, 22)))
        assertEquals(ActiveWord("/help", "/help", 27, 5, 5, 32), findActiveWord("Hey @john, use :smile: and /help", TextSelection(32, 32)))
    }

    @Test fun extractsJustTheActivePartWhenPresent() {
        assertEquals("@john", findActiveWordString("Hello @john", TextSelection(11, 11)))
        assertNull(findActiveWordString("Hello world", TextSelection(11, 11)))
    }

    @Test fun theQueryOmitsThePrefix() {
        assertEquals("user", getActiveWordQuery("@user"))
        assertEquals("smile", getActiveWordQuery(":smile"))
        assertEquals("help", getActiveWordQuery("/help"))
        assertEquals("tag", getActiveWordQuery("#tag"))
        assertEquals("", getActiveWordQuery("@"))
        assertEquals("", getActiveWordQuery(":"))
        assertEquals("", getActiveWordQuery("/"))
        assertEquals("", getActiveWordQuery("#"))
        assertEquals("", getActiveWordQuery(""))
        assertEquals("very_long_username", getActiveWordQuery("@very_long_username"))
    }
}
