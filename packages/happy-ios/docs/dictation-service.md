# Dictation through a transcription service

An agent chat's microphone and home's turn speech into text on the iPhone by
default: Apple's on-device recognition (`Dictation`, `DictationRecognition`),
nothing leaves the phone. Settings › Agents › Dictation can send recordings
to a transcription service instead: one the person hosts or uses, speaking
OpenAI's audio transcription API.

The microphone in channels and direct messages always uses the iPhone,
whatever is chosen here, and appears only in their empty composer; the New
Tab page's Channel and DM are the same. Words said on home are a task's: their
page opens on Thread, whatever it last had picked. Letting go sends to people, so going on with a draft or a caption stays the agent
chat's for now (`AgentInputCardConfiguration.resumesDictation`).

## Setting it up

Settings › Agents › Dictation (this device's, for every account here):

- **Transcribe**: *On this iPhone* (default) or *Transcription service*.
  The service can be chosen only once it has an address. Nothing is
  uploaded unless it is chosen.
- **Server URL**: the service's base, e.g. `https://transcribe.example.com`.
  Recordings go to `<base>/v1/audio/transcriptions` (a base ending in `/v1`
  is not doubled). `https` only, or `http` to this device or the local
  network (`localhost`, `*.local`, private, loopback and CGNAT addresses).
- **Model**: the `model` field, `whisper-1` unless changed.
  Opening Dictation or editing the address or key fetches `GET <base>/v1/models`
  with the same `/v1` rule and origin-bound key, even when dictation runs on
  the phone. This sends no audio. The list request has a five-second timeout
  and is never logged. Choose a server ID or use *Other…* to type one.
  The current name stays checked and is marked if missing from the list.
  Only on `api.openai.com` does the menu narrow the long list to names
  containing `whisper` or `transcribe`. Other hosts can use any names.
  Without an address or usable choices, a short hint explains why the row
  opens the text editor directly.
- **API key**: optional, sent as `Authorization: Bearer …`. Kept in the
  Keychain as the app's own item (service `happy-ios:transcription`,
  `AfterFirstUnlockThisDeviceOnly`), never shown again, never logged, not
  in a backup to another device. It is stored together with the server it
  was entered for (so it can only be entered once an address is set):
  changing the URL to another scheme, host or port removes it, and
  a key the Keychain failed to delete is still sent only to that server.
- **Test Connection** sends half a second of silence, with the key, and
  says whether the service answered as one should; the row keeps the
  answer (*Works*, *Failed*) while those settings stay unchanged. It runs only on that
  tap, also while *On this iPhone* is chosen; it carries no recording.
  It waits for a pending list and retries a failed lookup. Even a successful
  probe warns if the model is missing from the full server list, including
  an empty list. A service can silently fall back to another model.
  The silence goes as a WAV, while recordings go as AAC in an M4A file
  (`audio/mp4`, which OpenAI's API accepts): a service that can't read M4A
  (whisper.cpp's server without `--convert`) can pass the test, and its
  first dictation then fails with the service's answer.

Requests never follow a redirect (`NoRedirectURLSessionTransport`): a 3xx
is a refusal, so a recording or key never goes to another address.

Services known to speak the API: OpenAI, Groq, whisper.cpp's server,
Speaches (faster-whisper-server), LocalAI, and other self-hosted
gateways.

## What happens

- The gestures don't change: let go sends, stop while locked leaves a
  draft, slide left cancels. With a service, *Send Right Away* (off by
  default) decides what letting go, and the locked button while talking
  hands-free, do: off, the words come as a draft to check before sending,
  since nobody heard them while speaking (the locked button shows a check,
  "Done, as Draft"); on, they are sent as soon as they are back, unless
  the composer differs when the words come back, its text from what was
  there at the press or its pictures from when the wait began, or a
  forwarded message was attached or let go since the press, or the New Tab
  page's words go somewhere else now; then everything stays a draft (an
  edit undone in the meantime sends nothing extra, so it doesn't count). Stop always leaves a draft. Dictation on the iPhone sends as before.
- With either backend, words said in a Private task are only sent while it
  is known to be private still. If it was shared meanwhile, here or on
  another device, or home doesn't list the draft task (yet), they stay a
  draft.
- While the agent works, dictation can't be started in its chat, for
  either backend, with or without text or a photo. A tap on Stop stops
  and a tap on Send sends, as ever; a press held for 0.35 seconds on
  either does nothing, so a hold meant for dictation never stops the
  agent or sends the draft (`RecordButton.canRecord`). Until the
  conversation has been read, the agent's status on home decides, a muted
  bot's too, though its row doesn't show it; that one counts its
  subtasks' work and open questions as well. Where home doesn't know the
  agent either, nothing records until the conversation is read; a tap on
  Send still sends, and the draft stays as it is. A recording
  already under way when the agent starts goes on.
- To go on with a draft while the agent is idle, **hold Send for 0.35
  seconds**: stop, edit the text, put the cursor anywhere, and dictate
  again, as often as needed. The words go in at the cursor
  (`DictationInsertion`), with a space only where one belongs; the text on
  both sides, its line breaks and the attachments stay, and selected text
  is kept, the words going after it. A recording begun with anything in
  the composer, if only a space or a line break, never sends, however it
  ends, for either backend and with *Send Right Away* on: the locked
  button shows the check. Slide left and the text is as it was. A tap on
  Send, short of the 0.35 seconds, sends.
- The text can change under a recording on the iPhone. An edit beside the
  dictated words stays, and the words keep their place; an edit into
  them, or another text in their stead, stands as it is and the rest of
  the recording is not written. Selected words replaced by longer ones
  that begin the same count as such an edit. A space deleted beside the
  words stays gone. Either way nothing is sent. Punctuation
  typed right after the words stays with them as they are revised; slide
  left and it closes up to the text before, one space after it ("Buy
  fresh, milk" becomes "Buy, milk").
- After attaching a photo, a file or a forwarded message in chat, **hold Send for 0.35 seconds**
  to dictate a caption while the agent is idle. Wait for the Send
  arrow if the original is still loading and the button is locked. With no
  text yet, the usual release and draft settings apply to the message
  including its attachments; into text already there, the words go in at
  the cursor and it all stays a draft.
  Sliding left cancels dictation and keeps the photo. A short tap sends
  immediately, even with no caption. VoiceOver still finds Send.
- With a service, nothing is recognized while speaking. The recording is
  written to a temporary AAC file (`happy-dictation-*.m4a`); after the
  stop it is uploaded once as multipart (`file`, `model`,
  `response_format=json`, and `language` only when Multilingual dictation
  is off). The empty composer's placeholder says "Transcribing…" and the
  microphone shows a spinner; a tap on it cancels the upload.
- The words go only to the chat (or subtask) where the recording started,
  and only while it is still on screen and no newer recording began
  (`DictationDelivery`), and only while that chat is what the person
  sees: not covered by another screen or the full-screen editor, not in a
  transition, the app in the foreground. With chat pages, Activity,
  Changes and Browser are still the chat: the composer stays on screen
  under them. Leaving the chat, opening the
  editor or sending the app to the background while recording or waiting
  cancels: nothing goes into the chat,
  a draft stays as it was. Audio already uploaded can't be taken back;
  a cancel before the stop uploads nothing. Text typed while waiting
  stays; the words go in where the cursor was at the press, after
  anything typed there, however many edits were made around it. Into a
  text that replaced the draft they go at its cursor.
- A failure (unreachable, timeout, refused key, too large, a server error,
  an unreadable answer, a recording that couldn't be written whole) is
  said plainly and nothing goes into the chat. The service may have
  received the audio by then; only a recording that failed on the phone
  is never uploaded. A 404 says to check the server URL or a VPN the
  service needs: a server name that leads elsewhere without the VPN (a
  Tailscale address, say) is the usual cause. *Try Again* sends the same
  recording to the service once more, once the alert is gone, and its
  words come as the recording's would have. *Try on This
  iPhone* recognizes the same recording on the device once the alert is
  gone, and its words come as a draft (or, with Speech Recognition
  denied, the way to Settings); the app never switches on its own.
  *Discard* deletes it.

## Microphone and CarPlay

Both backends use an input-only audio session with Bluetooth hands-free
input enabled. Other playback may pause until dictation ends. Happy uses
the input iOS selects after activation. If that input is missing or the
engine cannot open it, Happy tries the built-in microphone once when
available and clears that preference when recording ends.

When the input or its format changes, Happy restarts capture and converts
new buffers to the format already in use by the file or Speech request.
There may be a short gap during the switch. An interruption, loss of all
input or a failed restart ends the recording. Words already recognized on
the phone stay as a draft. An incomplete service recording is discarded
without upload. Nothing is sent and the microphone stays off until the
next press.

To check this in a parked car, start with CarPlay already connected and
*Send Right Away* off. Record a short phrase, stop as a draft and check
the words. Repeat while disconnecting and reconnecting CarPlay. Check
both backends, then interrupt a recording with Siri and start a fresh one.
In a Debug build, filter the console or `Documents/dictation.log` for
`audio `. Check port types, rate, channel count, first buffer, route
decisions and any error domain and code. These lines omit device names,
IDs and speech. Other on-device recognition debug lines can contain words,
so share only the relevant audio lines.

To check a caption, pick a photo or paste one, then hold Send. In Debug,
look for `composer attachments=1 action=send hold=true` followed by
`composer hold over=send`, `press service=` with the permission status
and the usual `audio ` lines. A short tap logs `composer tap over=send`.
These events omit attachment names, paths and content.

## Privacy

- No audio history: the temporary file is deleted once the words are in,
  on cancel, on discard, and at the next launch if the app was killed
  meanwhile (`DictationCleanup.sweep`, from the app delegate).
- Service upload diagnostics contain only the outcome, duration and size,
  never the words, the key or the address.
- What the service keeps is the service's. Check its retention before
  choosing it.

## Tests

- `AgentInputStopDictationTests` checks the hit target and hold timer
  after attaching a photo, short taps, switching actions and removal.
- `HostedDictationResumeTests` goes on with a draft in a real chat: line
  breaks, a moved cursor, letting go, cancel, late and repeated callbacks,
  attachments, edits under the words, and holds and taps on Stop and Send
  while the agent works, also before its conversation is read. A
  service's recordings run from the press to the upload with a tone and a
  held answer in place of the microphone and the service
  (`Dictation.audioSource`, `transport`): several edits, another text, a
  cancel, a failure and Send Right Away. `DictationInsertionTests`
  and `AgentInputResumeDictationTests` cover the words' place and how the
  card writes them.
- `Tests/HappyUIKitTests/DictationMicrophoneTests.swift` covers simulated
  route changes, interruptions and PCM conversion on Mac and iOS, plus
  the session options and AAC file on iOS.
- `Tests/HappyCoreTests/TranscriptionServiceTests.swift`: backend choice,
  addresses, the key's Keychain item, the request, status and network
  failures, timeout, cancel, the delivery tickets.
- `Tests/HappyUIKitHostedTests/HostedDictationSettingsTests.swift`: the
  settings page.
- On a device: both backends in one chat and in a nested subtask, German
  with English terms, the phone in airplane mode, the service reachable and
  not, cancel and switching chats while transcribing, a draft kept, and
  a draft gone on with at the cursor over two or three recordings.
