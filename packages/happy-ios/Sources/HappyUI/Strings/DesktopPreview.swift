extension Strings {
    /// The guides' picture of Happy Desktop (`DesktopPreviewView`): its
    /// window's title and the buttons it shows, in Desktop's own words.
    /// English only, as the first screen's are.
    enum DesktopPreview {
        static let caption = "Happy desktop app on your computer"
        static let selfHost = "Self host on this computer"
        static let resume = "Continue mobile onboarding"
        static func label(_ button: String) -> String { "\(caption), pointing at \(button)" }
    }
}
