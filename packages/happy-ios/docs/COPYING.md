# Copying in the agent chat

What a copy puts on the pasteboard in an agent connection's chat: the
original as the computer has it, its spaces and line breaks as written, and
no line added. The relay's chat (a Happy CLI account) copies as it did.

| Where | What it copies |
|---|---|
| An answer's hold, **Copy Response** | The answer as it came (`ChatItem.source`; its text blocks joined by a blank line), what the turn's copy gives too. |
| A hold on one of its code blocks, **Copy Command** | That block's code exactly as written between its fences. An empty last line written in the block is kept; the line break before the closing fence, which only closes it, is not added. |
| A terminal call's row, held | The command exactly as it ran (`ToolDetail.command`), never the line's shortened words, and nothing when it came cut. |
| The person's message, **Copy** | The message as the computer has it: its first line's indentation and its last line break too, which the bubble doesn't draw. |
| **Copy Selection** over an answer, **Copy** over a person's message | The original from the first selected character to the last (`ExactCopy`, below). |

## Copy Selection

The chat draws a message as texts, one after another: a paragraph, a
heading, a list item, a table cell, a code block. What lies between them in
the original isn't drawn (list markers, fences, pipes, blank lines), nor the
marks around bold or code words and links, and a paragraph draws its soft
line breaks as spaces. Before, a selection copied the drawn texts and put
back separators of its own: a blank line between any two blocks
(`SelectionText.Piece.joiner`), `- ` and two spaces a level before a list
item (`MarkdownPiece.copiedMarker`), a tab between cells and a line break
between rows; and a paragraph's soft breaks came out as spaces.

`ExactCopy` (HappyCore) finds every drawn character in the original, in
order, so a selection copies the original between its first and last
characters, as written:

- line breaks, blank lines, indentation, list markers, a table's pipes and
  rule as they are there, never made up;
- begun at the start of a line's words, the line's own indentation and list
  marker come along (as the old copy brought its marker);
- marks come only in pairs: one the selection opens and that closes right
  after it (`**`, `` ` ``, a link's `](…)`), or closes and that opens right
  before it, comes whole, and one whose other half stays outside is left
  out; a code block's fences the same way, so a copy never opens a block or
  a bold it doesn't close.

Where the drawing can't be lined up with the original, there is no exact
copy and the selection copies as drawn, as before: words drawn that the
original doesn't have (a Happy reference shown by name, a link turned into
a button), a person's message with a file named under it, an original past
`ExactCopy.limit` (1,000,000 UTF-16 units).

Cost: lining up is linear in the original for what chats hold (a word's
first character is tried at up to 64 places, any other at up to 256 within
its line). It runs off the main thread as the message lifts, never while
the list is planned or drawn; a copy asked for before it ends works it out
then. A copy is linear in what it copies. Measured on Linux (debug build):
a 262 K character answer of 6,200 texts lines up in 43 ms and copies whole
in 20 ms (`ExactCopyTests.testALongAnswerLinesUpAndCopiesInLinearTime`).
