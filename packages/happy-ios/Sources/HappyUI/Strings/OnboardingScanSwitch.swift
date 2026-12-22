#if canImport(UIKit)
extension Strings {
    enum OnboardingScanSwitch {
        static var confirm: String { L.native_onboardingScanSwitch_confirm }

        static func prompt(_ destination: OnboardingScan) -> (title: String, message: String) {
            switch destination {
            case .local: (L.native_onboardingScanSwitch_prompt_local, L.native_onboardingScanSwitch_prompt_local_2)
            case .cloud: (L.native_onboardingScanSwitch_prompt_cloud, L.native_onboardingScanSwitch_prompt_cloud_2)
            case .phone: (L.native_onboardingScanSwitch_prompt_phone, L.native_onboardingScanSwitch_prompt_phone_2)
            case .computer: (L.native_onboardingScanSwitch_prompt_computer, L.native_onboardingScanSwitch_prompt_computer_2)
            case .invite: (L.native_onboardingScanSwitch_prompt_invite, L.native_onboardingScanSwitch_prompt_invite_2)
            case .team: (L.native_onboardingScanSwitch_prompt_team, L.native_onboardingScanSwitch_prompt_team_2)
            case .newCLI: (L.native_onboardingScanSwitch_prompt_newCLI, L.native_onboardingScanSwitch_prompt_newCLI_2)
            case .connectCLI: (L.native_onboardingScanSwitch_prompt_connectCLI, L.native_onboardingScanSwitch_prompt_connectCLI_2)
            case .device: (L.native_onboardingScanSwitch_prompt_device, L.native_onboardingScanSwitch_prompt_device_2)
            case .sharedLink: (L.native_onboardingScanSwitch_prompt_sharedLink, L.native_onboardingScanSwitch_prompt_sharedLink_2)
            }
        }
    }
}
#endif
