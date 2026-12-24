import Foundation

/// The code Happy Cloud emails to sign in with: six digits. Typed, filled
/// by iOS from Messages or Apple Mail, or pasted with the field's own edit
/// menu from wherever else the email was read (Gmail's app, say), which
/// iOS doesn't offer over the keyboard.
public enum EmailCode {
    public static let length = 6

    /// The code in pasted text: its first run of exactly six digits
    /// ("Your Happy code is 123456."), so a longer number beside it (an
    /// order, a year and a day) isn't taken for one; failing that, its
    /// digits when they are six in all (`123 456`, `123-456`). nil when
    /// there is no such thing. Only `0`–`9` count as digits.
    public static func find(in text: String) -> String? {
        var runs: [Substring] = []
        var start: String.Index?
        for index in text.indices {
            if isDigit(text[index]) {
                if start == nil { start = index }
            } else if let from = start {
                runs.append(text[from..<index])
                start = nil
            }
        }
        if let from = start { runs.append(text[from...]) }
        if let run = runs.first(where: { $0.count == length }) { return String(run) }
        let digits = runs.joined()
        return digits.count == length ? digits : nil
    }

    /// What a code field holds after an edit, however the text got in (a
    /// key, the keyboard's suggestion of a code from Messages or Mail, the
    /// edit menu's Paste): `text` is the field as the edit left it,
    /// `before` what it held until then.
    ///
    /// - The code in it, when it has one (`find`): "Your Happy code is
    ///   493021." pasted is `493021`, as is `493 021`.
    /// - Else, a key at a time, its digits, the first six of them: a code
    ///   being typed.
    /// - Else more than a key's worth arrived at once with no code in it.
    ///   Digits alone, six at most, are kept (part of a code, to go on
    ///   from); anything else ("See you at 9", a phone number) is refused
    ///   whole and the field stays as it was: digits cut out of something
    ///   else are not a code, and the sixth digit checks the code at once.
    public static func entered(_ text: String, after before: String) -> String {
        if let code = find(in: text) { return code }
        let digits = text.filter(isDigit)
        let whole = text.count > before.count + 1
        if whole, digits.count != text.count || digits.count > length { return before }
        return String(digits.prefix(length))
    }

    private static func isDigit(_ character: Character) -> Bool { character.asciiValue.map { (48...57).contains($0) } ?? false }
}
