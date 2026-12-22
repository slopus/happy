extension Analytics {
    /// One boba presentation. Only Yes counts as a click. Opting out invalidates
    /// both events through the same generation that clears the analytics queue.
    @MainActor
    public final class RatingLinkVisit {
        private let analytics: Analytics
        private var shownGeneration: Int?
        private var clicked = false

        public init(analytics: Analytics = .shared) { self.analytics = analytics }

        public func shown() {
            guard analytics.isRecording, shownGeneration != analytics.generation else { return }
            shownGeneration = analytics.generation
            clicked = false
            analytics.log(.ratingLinkShown)
        }

        public func tapped() {
            // A real tap also proves visibility if the appearance callback was missed.
            shown()
            guard let shownGeneration, analytics.isCurrent(shownGeneration), !clicked else { return }
            clicked = true
            analytics.log(.ratingLinkClicked)
        }
    }
}
