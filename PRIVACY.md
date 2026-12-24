# Privacy Policy for Happy Coder

**Last Updated: December 4, 2026**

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
- **Location:** we don't use your IP address for location. (PostHog receives the IP of each request.)
- **Turn it off** in Settings at any time. Turning it off stops sending at once and deletes the install ID.
- **Happy Agent**, the program that runs agents on your computer, sends no analytics.

### Subscription Management (Revenue Cat)
- **Random Purchase ID**: The iOS and Android apps manage the voice subscription with RevenueCat under a random ID created on your phone when the app is installed. It is not your Happy account ID or your email, and it is never sent to Happy's server.
- **Shared Through the Store**: When you subscribe, the app writes this ID onto the purchase in the App Store or Google Play, so your other phones signed in to the same Apple ID or Google account read it from the store and use the same subscription without restoring it.
- **What RevenueCat Receives**: That ID, the store's purchase receipts, and what you bought. It learns nothing about your Happy account, sessions, or content.
- **Data Separation**: The purchase ID is not linked to your Happy account or to the analytics IDs sent to PostHog, and it is never sent to PostHog - we cannot match Revenue Cat data with PostHog analytics

### Voice (Optional)
When you turn on voice, your device connects to ElevenLabs to provide the voice agent. Native apps use the ElevenLabs SDK with a LiveKit/WebRTC media connection; the web client uses the ElevenLabs web SDK over WebSocket.

- **Voice Audio**: ElevenLabs receives audio from your microphone during a voice session.
- **Voice Context**: The Happy app sends text to the voice agent so it can assist you. This can include active-session IDs and summaries; the current session's ID, project path, summary, message history, and new messages; session focus or readiness events; and pending permission requests, including the tool name and arguments. It may also include agent tool-call details configured for the voice session.
- **Encryption Boundary**: Voice audio and context sent to the voice agent are not covered by Happy's end-to-end encryption or zero-knowledge architecture. Happy's server does not proxy this audio or context. For Happy-managed voice, it authenticates your Happy account, checks usage limits, and obtains a voice-session token; it does not check or know about your subscription. It processes account, agent, conversation, and voice-usage metadata for that purpose.
- **Pseudonymous Voice Identifier**: For Happy-managed voice, Happy gives ElevenLabs a stable pseudonymous identifier derived from your Happy account ID using HMAC-SHA-256. This lets ElevenLabs apply per-user voice limits without using your raw Happy account ID as the voice user ID. The identifier can still link your voice sessions to one another.
- **Direct Connection**: If you configure your own ElevenLabs agent and choose to bypass Happy's token flow, Happy bypasses its managed token and usage-limit flow. The selected ElevenLabs agent still receives the voice audio and context described above.

## What We Don't Collect
- Your actual code or conversation content sent through Happy's encrypted synchronization service (we can't decrypt it). This does not include voice audio or context you choose to send directly to ElevenLabs during an active voice session.
- Personal information contained in encrypted messages, because we cannot decrypt those messages. If you use voice, ElevenLabs may receive personal information that you include in voice audio or context.
- Your location. Analytics doesn't use your IP address for location (see "Analytics" above).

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
- Deleted data is permanently removed from our servers within 30 days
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
- **PostHog**: the usage analytics described above
- **RevenueCat**: subscription management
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
