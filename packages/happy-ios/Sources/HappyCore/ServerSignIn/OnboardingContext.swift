import Foundation
import HappyWire
#if canImport(StoreKit)
import StoreKit
#endif

/// What the phone tells Happy Cloud's onboarding agent about itself and
/// how its person has set it up, so the agent can speak their language and
/// fit their device (happy-cluster docs/onboarding-chat.md). It goes with
/// every read of the chat as `Happy-Onboarding-Context`: base64url, without
/// padding, of a JSON object. Every field is optional and left out when it
/// isn't known, never sent empty or null. Only what any app reads without
/// asking: never the device's name, the person's contacts or location.
public struct OnboardingContext: Encodable, Equatable, Sendable {
    public var appLanguage: String?
    public var preferredLanguages: [String]?
    public var locale, region, timeZone: String?
    public var utcOffsetMinutes: Int?
    public var hourCycle, firstDayOfWeek, calendar, measurementSystem, currency: String?
    public var store, storeCountry: String?
    public var osName, osVersion, osBuild, deviceModel, deviceManufacturer, cpuArch: String?
    public var cpuCores, memoryGb: Int?
    public var appVersion, appBuild: String?
    public var screen, appearance: String?
    public var textScale: Double?

    public init() {}

    enum CodingKeys: String, CodingKey {
        case appLanguage = "app_language", preferredLanguages = "preferred_languages", locale, region, timeZone = "time_zone"
        case utcOffsetMinutes = "utc_offset_minutes", hourCycle = "hour_cycle", firstDayOfWeek = "first_day_of_week", calendar
        case measurementSystem = "measurement_system", currency, store, storeCountry = "store_country"
        case osName = "os_name", osVersion = "os_version", osBuild = "os_build", deviceModel = "device_model"
        case deviceManufacturer = "device_manufacturer", cpuArch = "cpu_arch", cpuCores = "cpu_cores", memoryGb = "memory_gb"
        case appVersion = "app_version", appBuild = "app_build", screen, appearance, textScale = "text_scale"
    }

    /// The most the header carries before encoding.
    static let limit = 4096

    /// The header's value: every string trimmed and kept only when it is
    /// 1–64 characters without control characters, at most eight
    /// languages, and nil past `limit` bytes (which those bounds keep it under).
    public var header: String? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        guard let data = try? encoder.encode(cleaned), data.count <= Self.limit else { return nil }
        return CanonicalBase64URL.encode(data)
    }

    var cleaned: OnboardingContext {
        func clean(_ value: String?) -> String? {
            guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
            return UserEnvironment.name(value)
        }
        var copy = self
        for path: WritableKeyPath<OnboardingContext, String?> in [
            \.appLanguage, \.locale, \.region, \.timeZone, \.hourCycle, \.firstDayOfWeek, \.calendar, \.measurementSystem, \.currency,
            \.store, \.storeCountry, \.osName, \.osVersion, \.osBuild, \.deviceModel, \.deviceManufacturer, \.cpuArch,
            \.appVersion, \.appBuild, \.screen, \.appearance,
        ] { copy[keyPath: path] = clean(self[keyPath: path]) }
        let languages = (preferredLanguages ?? []).compactMap(clean).prefix(8)
        copy.preferredLanguages = languages.isEmpty ? nil : Array(languages)
        if let minutes = utcOffsetMinutes, !(-720...840).contains(minutes) { copy.utcOffsetMinutes = nil }
        if let cores = cpuCores, cores <= 0 { copy.cpuCores = nil }
        if let memory = memoryGb, memory <= 0 { copy.memoryGb = nil }
        if let scale = textScale, !(scale.isFinite && scale > 0) { copy.textScale = nil }
        return copy
    }
}

// MARK: Reading it

extension OnboardingContext {
    /// What the screen shows: what only UIKit can tell, handed in by the
    /// chat's screen (HappyCore imports no UIKit).
    public struct Display: Equatable, Sendable {
        public var screen: String?
        public var appearance: String?
        public var textScale: Double?

        /// `width`×`height` in points, portrait whichever way the phone is
        /// held, `@` its scale; `textScale` 1 at the default text size.
        public init(width: Double, height: Double, scale: Double, dark: Bool, textScale: Double) {
            if width > 0, height > 0, scale > 0 {
                screen = "\(Self.number(min(width, height)))x\(Self.number(max(width, height)))@\(Self.number(scale))"
            }
            appearance = dark ? "dark" : "light"
            if textScale.isFinite, textScale > 0 { self.textScale = (textScale * 100).rounded() / 100 }
        }

        static func number(_ value: Double) -> String {
            value == value.rounded() ? String(Int(value)) : String((value * 100).rounded() / 100)
        }
    }

    /// The screen's latest description, kept for the next read.
    public static var display: Display? {
        get { live.lock.withLock { live.display } }
        set { live.lock.withLock { live.display = newValue } }
    }

    /// Asks StoreKit once for where the app came from and its storefront's
    /// country, off the reads: a read sends them once they are known.
    public static func prepare() {
        guard live.lock.withLock({ () -> Bool in
            defer { live.started = true }
            return !live.started
        }) else { return }
        #if DEBUG
        live.lock.withLock { live.store = "dev" }
        #endif
        #if canImport(StoreKit) && os(iOS)
        Task.detached(priority: .utility) {
            if let code = await Storefront.current?.countryCode, let country = alpha2(code) {
                live.lock.withLock { live.storeCountry = country }
            }
            #if !DEBUG
            if let environment = try? await AppTransaction.shared.unsafePayloadValue.environment {
                let store: String? = switch environment {
                case .production: "app_store"
                case .sandbox: "testflight"
                case .xcode: "dev"
                default: nil
                }
                live.lock.withLock { live.store = store }
            }
            #endif
        }
        #endif
    }

    /// This phone now: its settings read at each call, so a change shows in
    /// the next read, and StoreKit's and the screen's answers once known.
    public static func current(locale: Locale = .autoupdatingCurrent, timeZone: TimeZone = .autoupdatingCurrent,
                               calendar: Calendar = .autoupdatingCurrent, languages: [String] = Locale.preferredLanguages,
                               bundle: Bundle = .main, now: Date = Date()) -> OnboardingContext {
        prepare()
        var context = OnboardingContext()
        context.appLanguage = bundle.preferredLocalizations.first
        context.preferredLanguages = languages
        context.locale = UserEnvironment.bcp47(locale)
        context.region = locale.region?.identifier
        context.timeZone = timeZone.identifier
        context.utcOffsetMinutes = timeZone.secondsFromGMT(for: now) / 60
        context.hourCycle = switch locale.hourCycle {
        case .zeroToEleven, .oneToTwelve: "h12"
        case .zeroToTwentyThree, .oneToTwentyFour: "h23"
        @unknown default: nil
        }
        context.firstDayOfWeek = weekday(calendar.firstWeekday)
        context.calendar = UserEnvironment.calendarName(calendar.identifier)
        context.measurementSystem = switch locale.measurementSystem {
        case .metric: "metric"
        case .us: "us"
        case .uk: "uk"
        default: nil
        }
        context.currency = locale.currency?.identifier

        let (store, country, display) = live.lock.withLock { (live.store, live.storeCountry, live.display) }
        context.store = store
        context.storeCountry = country

        let process = ProcessInfo.processInfo
        let os = process.operatingSystemVersion
        context.osVersion = "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)"
        #if os(iOS)
        let model = CloudDevice.machine
        context.deviceModel = model
        context.osName = model?.hasPrefix("iPad") == true ? "iPadOS" : "iOS"
        context.osBuild = sysctlString("kern.osversion")
        context.deviceManufacturer = "Apple"
        #endif
        #if arch(arm64)
        context.cpuArch = "arm64"
        #elseif arch(x86_64)
        context.cpuArch = "x86_64"
        #endif
        context.cpuCores = process.processorCount
        context.memoryGb = Int((Double(process.physicalMemory) / 1_073_741_824).rounded(.up))
        context.appVersion = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
        context.appBuild = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String

        context.screen = display?.screen
        context.appearance = display?.appearance
        context.textScale = display?.textScale
        return context
    }

    /// `Calendar.firstWeekday` (1 Sunday … 7 Saturday) by name.
    static func weekday(_ firstWeekday: Int) -> String? {
        let names = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"]
        return (1...7).contains(firstWeekday) ? names[firstWeekday - 1] : nil
    }

    #if os(iOS)
    private static func sysctlString(_ name: String) -> String? {
        var size = 0
        guard sysctlbyname(name, nil, &size, nil, 0) == 0, size > 0 else { return nil }
        var bytes = [CChar](repeating: 0, count: size)
        guard sysctlbyname(name, &bytes, &size, nil, 0) == 0 else { return nil }
        return String(decoding: bytes.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }
    #endif

    private final class Live: @unchecked Sendable {
        let lock = NSLock()
        var started = false
        var store: String?
        var storeCountry: String?
        var display: Display?
    }

    private static let live = Live()
}

// MARK: Storefront countries

extension OnboardingContext {
    /// An ISO 3166-1 alpha-3 code (StoreKit's `Storefront.countryCode`) as
    /// its alpha-2 code; nil for one that isn't a country.
    static func alpha2(_ alpha3: String) -> String? {
        countries[alpha3.trimmingCharacters(in: .whitespaces).uppercased()]
    }

    /// Every officially assigned ISO 3166-1 code, alpha-3 then alpha-2, and
    /// Kosovo's user-assigned ones (the App Store's `XKS`, and `XKX`).
    static let countries: [String: String] = {
        let table = """
        ABW AW AFG AF AGO AO AIA AI ALA AX ALB AL AND AD ARE AE ARG AR ARM AM ASM AS ATA AQ ATF TF ATG AG AUS AU AUT AT AZE AZ
        BDI BI BEL BE BEN BJ BES BQ BFA BF BGD BD BGR BG BHR BH BHS BS BIH BA BLM BL BLR BY BLZ BZ BMU BM BOL BO BRA BR BRB BB
        BRN BN BTN BT BVT BV BWA BW CAF CF CAN CA CCK CC CHE CH CHL CL CHN CN CIV CI CMR CM COD CD COG CG COK CK COL CO COM KM
        CPV CV CRI CR CUB CU CUW CW CXR CX CYM KY CYP CY CZE CZ DEU DE DJI DJ DMA DM DNK DK DOM DO DZA DZ ECU EC EGY EG ERI ER
        ESH EH ESP ES EST EE ETH ET FIN FI FJI FJ FLK FK FRA FR FRO FO FSM FM GAB GA GBR GB GEO GE GGY GG GHA GH GIB GI GIN GN
        GLP GP GMB GM GNB GW GNQ GQ GRC GR GRD GD GRL GL GTM GT GUF GF GUM GU GUY GY HKG HK HMD HM HND HN HRV HR HTI HT HUN HU
        IDN ID IMN IM IND IN IOT IO IRL IE IRN IR IRQ IQ ISL IS ISR IL ITA IT JAM JM JEY JE JOR JO JPN JP KAZ KZ KEN KE KGZ KG
        KHM KH KIR KI KNA KN KOR KR KWT KW LAO LA LBN LB LBR LR LBY LY LCA LC LIE LI LKA LK LSO LS LTU LT LUX LU LVA LV MAC MO
        MAF MF MAR MA MCO MC MDA MD MDG MG MDV MV MEX MX MHL MH MKD MK MLI ML MLT MT MMR MM MNE ME MNG MN MNP MP MOZ MZ MRT MR
        MSR MS MTQ MQ MUS MU MWI MW MYS MY MYT YT NAM NA NCL NC NER NE NFK NF NGA NG NIC NI NIU NU NLD NL NOR NO NPL NP NRU NR
        NZL NZ OMN OM PAK PK PAN PA PCN PN PER PE PHL PH PLW PW PNG PG POL PL PRI PR PRK KP PRT PT PRY PY PSE PS PYF PF QAT QA
        REU RE ROU RO RUS RU RWA RW SAU SA SDN SD SEN SN SGP SG SGS GS SHN SH SJM SJ SLB SB SLE SL SLV SV SMR SM SOM SO SPM PM
        SRB RS SSD SS STP ST SUR SR SVK SK SVN SI SWE SE SWZ SZ SXM SX SYC SC SYR SY TCA TC TCD TD TGO TG THA TH TJK TJ TKL TK
        TKM TM TLS TL TON TO TTO TT TUN TN TUR TR TUV TV TWN TW TZA TZ UGA UG UKR UA UMI UM URY UY USA US UZB UZ VAT VA VCT VC
        VEN VE VGB VG VIR VI VNM VN VUT VU WLF WF WSM WS YEM YE ZAF ZA ZMB ZM ZWE ZW XKS XK XKX XK
        """
        let codes = table.split(whereSeparator: \.isWhitespace).map(String.init)
        return Dictionary(uniqueKeysWithValues: stride(from: 0, to: codes.count - 1, by: 2).map { (codes[$0], codes[$0 + 1]) })
    }()
}

extension CloudAccount {
    /// The header every read of the onboarding chat carries.
    static var onboardingContextHeaders: [String: String] {
        OnboardingContext.current().header.map { ["Happy-Onboarding-Context": $0] } ?? [:]
    }
}
