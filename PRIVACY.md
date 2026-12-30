# Privacy Policy for Happy Coder

**Last Updated: December 30, 2026**

## Overview

Happy Coder is committed to protecting your privacy. This policy explains how we handle data in our zero-knowledge encrypted synchronization features and in the optional voice feature, which has a separate data flow described below.

## What We Collect

### Encrypted Data
- **Messages and Code**: All your Claude Code conversations and code snippets are end-to-end encrypted on your device before transmission. We store this encrypted data but have no ability to decrypt or read it.
- **Encryption Keys**: When you pair devices, encryption keys are transmitted between your devices in encrypted form. We cannot access or decrypt these keys.

### Metadata (Not Encrypted)
- **Message IDs**: Unique identifiers for message ordering and synchronization
- **Timestamps**: When messages were created and synced
- **Device IDs**: Anonymous identifiers for device pairing
- **Session IDs**: Identifiers for your Claude Code terminal sessions
- **Push Notification Tokens**: Device tokens for sending push notifications via Expo's push notification service

### Analytics (PostHog)
Happy sends product analytics to PostHog so we can see which features people use, where onboarding loses people, and where the app breaks. This applies to the desktop, iOS and Android apps.

- **What we record:** actions such as onboarding steps, sign-ins, messages sent (not their content), tasks created and screens opened, plus app, OS and device type.
- **IDs:** each install has a random ID. Events also carry IDs for the account you're using:
  - Happy Cloud: a hash of your server's ID and your user ID. Happy can match this to your Happy Cloud account. It links your activity in that account across desktop and phone. Events also carry a separate hash of the server's ID, which lets us group events by server and count people per server, and your role on that server (owner or member).
  - Happy relay account: an ID derived from your account's secret key. Happy can't match it to your account.
  - Your own computer: a hash of its agent's ID, and a separate hash that lets us group events by computer.
  - Self-hosted team servers: no account or server ID is sent.

  Until you save your profile on a Happy Cloud server, events use the install ID instead of the account hash, but the server hash is still sent. Happy Cloud events that belong to no server yet, such as signing in, carry the install ID and no server hash. On a computer whose Happy Agent is too old to report an ID, events use the install ID and no hash.

  Because the install ID stays the same, PostHog can see which accounts are used on the same device.
- **Never sent:** message content, prompts, code, file names or paths, names, emails, and project, bot or account names.
- **Location:** analytics events don't include your location, and we don't use your IP address for location in analytics. (PostHog receives the IP of each request.) Happy Cloud does estimate your location, separately from analytics: see "Location and Device Settings (Happy Cloud)" below.
- **Turn it off** in Settings at any time. Turning it off stops sending at once and deletes the install ID.
- **Happy Agent**, the program that runs agents on your computer, sends no analytics.

### Location and Device Settings (Happy Cloud)
This applies when you use a Happy Cloud server. It is not end-to-end encrypted.

- **Device settings:** for each device you use, the server keeps its type (phone, tablet, computer or browser), time zone, languages, date and clock format, and when you last used it.
- **Estimated location:** the server keeps an approximate location for each device: country, region, city and coordinates. Cloudflare, which carries traffic to Happy Cloud, estimates it from your IP address. It can be wrong, for example when you use a VPN. We don't store your IP address with it. This happens automatically, and there is no setting to turn it off.
- **Device location (optional):** if you turn on "Share device location", the app also sends the approximate location your device reports, with how accurate it is. It is off by default and set separately for each device and server. The app asks for approximate location only, reads it once when you turn it on and again when you open the app if the last reading is more than 15 minutes old, and never reads it in the background.
- **Latest only:** a new location replaces the last one. We don't keep a history of where you have been.
- **What people on your server see:** your profile shows them your local time, languages, the type of device you last used and when. They see your city, region and country only if you turn on "Show my location on my profile", which is off by default. Your profile never shows them coordinates.
- **What artifacts and Spaces see:** a page you open in Happy can read your own device settings and location, including coordinates. What it does with them is up to the page, which may save them where other people on your server can see them.
- **What agents see:** agents are told your time zone, languages and date and clock format. They are not told your location, with one exception: when you set up Happy Cloud, the onboarding agent is told the country, region and city estimated from your IP address, and that stays with your onboarding chat.

### Subscription Management (Revenue Cat)
- **Random Purchase ID**: The iOS and Android apps manage the voice subscription with RevenueCat under a random ID created on your phone when the app is installed. It is not your Happy account ID or your email, and the app never sends it to Happy's server by itself. If you use Happy Cloud, the server receives it inside the store's record of your purchase and does not keep it: see "Subscription Credits (Happy Cloud)" below.
- **Shared Through the Store**: When you subscribe, the app writes this ID onto the purchase in the App Store or Google Play, so your other phones signed in to the same Apple ID or Google account read it from the store and use the same subscription without restoring it.
- **What RevenueCat Receives**: That ID, the store's purchase receipts, and what you bought. It learns nothing about your Happy account, sessions, or content.
- **Data Separation**: We don't store the purchase ID with your Happy account or link it to the analytics IDs sent to PostHog, and it is never sent to PostHog - we cannot match Revenue Cat data with PostHog analytics

### Subscription Credits (Happy Cloud)
A subscription bought in the iOS or Android app also includes monthly Happy credits for one Happy Cloud server. To add them, Happy Cloud has to know which Happy account has the subscription. This applies only when you are signed in to Happy Cloud on a phone whose Apple ID or Google account holds an active subscription. It is not end-to-end encrypted.

- **What the app sends:** the store's proof of your purchase: on iOS the transaction signed by Apple, on Android Google Play's purchase token and the product's name. It is sent automatically, at launch, when you return to the app, and after you sign in, subscribe or restore. It goes only to Happy Cloud, never to a server you host yourself, to your own computer or to the Happy relay. We don't put it in analytics or logs.
- **What Happy Cloud keeps with your Happy account:** the store's identifiers for the subscription and its payments, their dates and status, the product, and the server you chose for the credits. This links your purchase to your Happy account.
- **What Happy Cloud doesn't keep:** the random purchase ID described above. The store's record contains it, so the server receives it when it checks your purchase, and then discards it. The store never gives us your card details.
- **Checking with the store:** Happy Cloud asks Apple or Google about the subscription, and they tell it about renewals, cancellations and refunds, so that each payment adds its credits once.
- **What it is used for:** adding the credits, taking them back after a refund, and keeping one subscription from being used by two accounts. We don't use it for advertising or tracking.

### Voice (Optional)
When you turn on voice, your device connects to ElevenLabs to provide the voice agent. Native apps use the ElevenLabs SDK with a LiveKit/WebRTC media connection; the web client uses the ElevenLabs web SDK over WebSocket.

- **Voice Audio**: ElevenLabs receives audio from your microphone during a voice session.
- **Voice Context**: The Happy app sends text to the voice agent so it can assist you. This can include active-session IDs and summaries; the current session's ID, project path, summary, message history, and new messages; session focus or readiness events; and pending permission requests, including the tool name and arguments. It may also include agent tool-call details configured for the voice session.
- **Encryption Boundary**: Voice audio and context sent to the voice agent are not covered by Happy's end-to-end encryption or zero-knowledge architecture. Happy's server does not proxy this audio or context. For Happy-managed voice, it authenticates your Happy account, checks usage limits, and obtains a voice-session token; it does not check your subscription to allow a call. It processes account, agent, conversation, and voice-usage metadata for that purpose.
- **Pseudonymous Voice Identifier**: For Happy-managed voice, Happy gives ElevenLabs a stable pseudonymous identifier derived from your Happy account ID using HMAC-SHA-256. This lets ElevenLabs apply per-user voice limits without using your raw Happy account ID as the voice user ID. The identifier can still link your voice sessions to one another.
- **Direct Connection**: If you configure your own ElevenLabs agent and choose to bypass Happy's token flow, Happy bypasses its managed token and usage-limit flow. The selected ElevenLabs agent still receives the voice audio and context described above.

## What We Don't Collect
- Your actual code or conversation content sent through Happy's encrypted synchronization service (we can't decrypt it). This does not include voice audio or context you choose to send directly to ElevenLabs during an active voice session.
- Personal information contained in encrypted messages, because we cannot decrypt those messages. If you use voice, ElevenLabs may receive personal information that you include in voice audio or context.
- Your precise location, your location in the background, or a history of your locations. Happy Cloud does keep your latest approximate location (see "Location and Device Settings (Happy Cloud)" above).

## How We Use Data

### Encrypted Data
- Stored on our servers solely for synchronization between your devices
- Transmitted to your paired devices when requested
- Retained until you delete it through the app

### Metadata
- Message IDs and timestamps are used to maintain proper message ordering
- Device IDs enable secure pairing between your devices
- Session IDs track your Claude Code terminal sessions for synchronization
- Push notification tokens are stored to enable notifications through Expo's service

### Location and Device Settings
- Time zone, languages and formats are used to show times and dates correctly and to tell your agents how you read them
- Location is used to show where you are on your profile and to let artifacts and Spaces you open adapt to where you are
- The country, region and city estimated from your IP address help the onboarding agent set you up
- We don't use your location for advertising or tracking

### Push Notifications
Push notifications are sent directly from your devices to each other, not from our backend. This means:
- We never see the content of your notifications
- Notification content is generated on your device
- Only device-to-device communication occurs for notification content
- We use Expo's push notification service solely as a delivery mechanism

## Data Security

- **End-to-End Encryption**: Using TweetNaCl (same as Signal) for sensitive data transmitted through Happy's encrypted synchronization service
- **Zero-Knowledge**: We cannot decrypt encrypted synchronization data even if compelled
- **Secure Key Exchange**: Encryption keys are transmitted between your devices only in encrypted form that we cannot access
- **Open Source**: Our encryption implementation is publicly auditable
- **No Backdoors**: The architecture makes it impossible for us to access encrypted synchronization content

The optional voice feature is an exception to the encrypted synchronization model: ElevenLabs must receive the audio and text context it processes to provide the voice agent. See "Voice (Optional)" above.

## Data Retention

- Encrypted messages are retained indefinitely until you delete them
- Metadata is retained for system functionality
- Turning off "Share device location", or taking away the app's location permission, deletes that device's own location from the server the next time the app can reach it. The estimate from your IP address stays.
- Leaving a Happy Cloud server deletes your devices' locations there
- A device you haven't used for 30 days, with its location, is no longer shown or used. Its record is deleted the next time another of your devices reports its settings.
- Deleted data is permanently removed from our servers within 30 days
- Subscription records linked to your Happy account are kept while they are needed to add credits, handle refunds and keep a payment from being counted twice
- Voice audio, voice-session context, and voice-usage records processed or retained by ElevenLabs are subject to ElevenLabs' own practices and privacy policy; they are not stored as Happy encrypted synchronization data.

## Your Rights

You have the right to:
- Delete all your data through the app
- Export your encrypted data
- Audit our open-source code
- Use the app without providing any personal information

## Data Sharing

We share data with service providers only as needed to provide the features described in this policy:

- **Expo**: push notification delivery
- **Cloudflare**: carries traffic to Happy Cloud and estimates location from your IP address
- **PostHog**: the usage analytics described above
- **RevenueCat**: subscription management
- **Apple and Google**: sell the subscription, and confirm it to Happy Cloud when it is linked to your Happy account
- **ElevenLabs**: the optional voice-agent service and voice-usage measurement. On native apps, voice media uses ElevenLabs' LiveKit/WebRTC transport; the web client uses ElevenLabs' WebSocket-based SDK.

We do not send encrypted synchronization content to these providers as part of ordinary synchronization. Voice audio and context are the exception described in "Voice (Optional)" above.

## Changes to This Policy

We will notify users of any material changes to this privacy policy through the app. Continued use of the service after changes constitutes acceptance.

## Contact

For privacy concerns or questions:
- GitHub Issues: https://github.com/slopus/happy/issues

## Compliance

Happy Coder is designed with privacy by default and complies with:
- GDPR (General Data Protection Regulation)
- CCPA (California Consumer Privacy Act)
- Privacy by Design principles

---

**Remember**: Your encryption keys are only shared between your own devices in encrypted form. We cannot read code or conversations transmitted through Happy's encrypted synchronization service. Content you choose to send through voice is processed by ElevenLabs as described in "Voice (Optional)" above.
