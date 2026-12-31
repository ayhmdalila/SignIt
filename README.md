# SignIt

**Android tester APK (staging)** · [Download from GitHub Actions](https://github.com/ayhmdalila/SignIt/actions/runs/53019797074/artifacts/18352723085) · Artifact expires January 14, 2027.

For the public web workspace, Zoom SDK and live IRIS setup, see [web/README.md](web/README.md). Browser and native platform limits and verification status are documented there.

## SDKs and endpoints

SignIt uses the **Zoom Meeting SDK** for existing meetings. Android uses the native SDK 7.2.5 through Kotlin and Flutter platform views. The browser uses the Zoom Meeting SDK for Web. Both request a participant signature from the SignIt backend. The mobile backend exposes `/zoom` and the web exposes `/api/zoom-signature` through the authenticated Zoom signing gateway. Zoom controls meeting admission, chat permissions, participant video and audio.

**IRIS 5** is the sign-recognition engine. With consent, the app requests a short-lived session from the SignIt backend, then streams camera frames to Sign-Speak over WebRTC. The backend calls `POST /v1/realtime/client_secrets` with `iris.5.glance`, `iris.5.glimpse` interim results and automatic sign-activity detection. The client negotiates `POST /v1/realtime/calls` and receives interim and final events on `sign-speak-events`. Only final phrases can be spoken or sent. The optional clip fallback uses `POST /v1/sign/translations` and polls the resulting translation ID. Provider keys stay on the server. Live access requires provider entitlement and credits.

Android exposes Zoom participant video via `MobileRTCVideoView` and sends synthesized device speech via `ZoomSDKAudioRawDataHelper.setExternalAudioSource`. The browser's meeting speech setup requires sharing the SignIt tab with audio in Zoom. Native video rendering and external audio still require a two-participant device test to verify actual delivery.
An iPhone and Android app that turns American Sign Language (ASL) into live speech and chat messages in existing Zoom meetings, without asking anyone else to install it.

## Prototype status

The pitch above describes the target. Before the IRIS 5 build window the repository contained that pitch, an empty ignore file and the 0BSD license. The Flutter shell, Kotlin integration, USB backend and tests are new. No community validation, live meeting, live translation, judge access or iPhone result is claimed here.

Home opens directly to Zoom join, Rejoin and Practice. Join opens a private preview before consent. Use Settings for System, Light or Dark appearance, text size, camera orientation, backup, usage and Debug. Camera rotation moves in 90° steps, applies to Zoom, live IRIS and subsequent clips, and persists across launches. The front preview mirrors the outgoing orientation.

In Settings, turn on Debug and open Debug controls for independent Mock video and Mock text switches, recognition mode, simulated errors, and Zoom video, speech and chat output switches. Turning off Debug restores build defaults. Debug and profile builds default to mock recognition. Release builds default to live IRIS. Override either with `--dart-define=IRIS_MODE=mock` or `--dart-define=IRIS_MODE=live`. A live build uses the camera and IRIS only after user action and consent. Practice starts with local samples outside Debug. With mock video and live recognition, only an explicitly confirmed upload sends the selected MP4 to IRIS. Mock playback alone uses no credits. Zoom outputs remain real when enabled.

The [Hello1 ASL video by E5SUON](https://commons.wikimedia.org/wiki/File:Hello1.ogv) was converted to silent MP4 and looping GIF. Both media files remain under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The 0BSD code license remains unchanged.

The first Android experiment uses a custom Zoom Meeting SDK UI, CameraX front preview and I420 video, an external microphone fed by English device TTS, and meeting-wide chat when permitted. Its mock recognizer corrects a simulated interim phrase. Swipe or use the arrows to browse Zoom cameras. Pins use the same four slots as the current page. Unpin one to browse if all four are pinned. SignIt removes off-page video units before requesting replacements and keeps only pins when the gallery scrolls fully out of view. Pins clear when a camera stops or the meeting closes. SignIt attempts to join Zoom audio muted independently of synthesized speech. Use Join audio to retry, Mute incoming audio to pause listening, and Speaker when Zoom allows routing. Meeting chat reads public messages and messages addressed directly to you from the last 40 SDK message IDs. Expand to see private text. Outgoing chat is always addressed to everyone and requires confirmation. SignIt keeps incoming messages in memory during the meeting. To test without IRIS credits, keep both mocks on and use a second Zoom client to share video, speak, send public and private text, then delete a message and check that it disappears. In live mode, tap **Start live** and consent once. Wait for **Ready**, then sign normally. Android sends silent camera frames directly to [IRIS 5 via WebRTC](https://docs.sign-speak.com/guides/realtime). Sign-Speak detects starts and stops. Review each final or explicitly enable Auto-speak with Zoom audio. Pause disconnects IRIS, ends automatic speech and leaves Zoom video sharing unchanged. Resume reconnects. Camera preview alone sends nothing to IRIS. Turn off hands-free on the home screen for manual clips. Realtime detection and speech still need end-to-end device verification. Captions, the iOS native bridge and keyboard are pending.

**Usage** shows a local demo profile, simulated top-ups and estimates, with no payment or transfer. Recognition uses reported input seconds at an illustrative 0.5 demo credits/minute. Detection time is estimated separately from the connection, including idle time. Its additional charge is excluded. Usage can be incomplete after disconnects. The mock balance does not limit actual provider spending.

**Microsoft Teams** opens supported links outside SignIt without translation or metering. **Try demo** simulates guest time until pause or exit and counts simulated messages at [Microsoft's Teams interoperability rates](https://learn.microsoft.com/en-us/azure/communication-services/concepts/pricing/teams-interop-pricing). No Teams messages are sent. Live IRIS in this demo still consumes real provider usage. Integrated Teams calls require an Azure Communication Services resource, server-issued tokens and a tested calling bridge.

## Windows development

Use Flutter 3.47.0, Dart 3.13, Android SDK 36, a compatible JDK, Node 24 and an authorized ARM64 phone. Commands below affect only the current PowerShell session. Substitute local paths as needed.

```powershell
$env:ANDROID_HOME='D:\Android\Sdk'
$env:JAVA_HOME='D:\Android\Android Studio\jbr'
$env:Path="D:\Android\Flutter SDK\flutter\flutter\bin;$env:JAVA_HOME\bin;$env:ANDROID_HOME\platform-tools;$env:Path"
adb get-state
.\backend\usb.ps1 -Once
if (!(Test-Path backend/.env)) { Copy-Item backend/.env.example backend/.env }
node --env-file=backend/.env backend/server.mjs
```

Leave that terminal running. ADB can drop the port mapping when the cable disconnects. In a separate PowerShell terminal with the same SDK paths, run `.\backend\usb.ps1` from the repository root to restore forwarding whenever the same phone reconnects. Ctrl+C stops the watcher. Use `-Once` for one repair. Use another terminal with the same session paths for the client.

```powershell
node --test backend/server.test.mjs
Set-Location mobile
flutter pub get
flutter analyze
flutter test
flutter run --debug --dart-define=IRIS_MODE=mock
```

Choose **Practice** for a local mock. Enable the simulated error in Debug controls to exercise recovery. Live recognition requires both the server setting and the app switch. A mock phrase can reach a real Zoom meeting only through an explicit confirmation. Do not send test content to unsuspecting participants.

## Provider setup

* Create a [Zoom Marketplace General App](https://developers.zoom.us/docs/meeting-sdk/get-credentials/) under the host account and enable Meeting SDK under Embed. Keep development credentials in the ignored backend environment file. Set ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET once. Enter each meeting ID or Zoom link in SignIt. The backend issues a participant token for the requested meeting. Host from regular Zoom under that account. The Android app joins as a participant. Use the actual meeting passcode separately for protected links. External hosting needs separate review and authorization.
* Set SIGN_SPEAK_API_KEY and IRIS_MODE=live **only on the server** for the [IRIS 5 API](https://docs.sign-speak.com/). Restart after configuration changes. Test one authorized phrase before consuming more credits. The clip endpoint accepts MP4 up to 8 MiB and polls for the final translation. It never substitutes mock results.
* This listener is for a trusted development computer and phone only. Other local software can access it. Never tunnel, publish or bind it to a public interface. Stop with Ctrl+C and remove the USB mapping with `adb reverse --remove tcp:8787`. Release builds need HTTPS and a separately secured backend.

## Rejoining on Android

After reaching the Zoom waiting room or entering a meeting, SignIt remembers one meeting ID, display name and passcode encrypted with Android Keystore in app-private storage excluded from backup. Anyone using the unlocked device can rejoin. **Rejoin last meeting** returns to preview for confirmation. Use **Forget last meeting** beside it to delete the saved details. Before uninstalling, choose **Back up meeting** and save the encrypted file in Documents with a strong, unique passphrase. After reinstalling, use **Restore meeting** with that passphrase and file. Forgetting the local meeting leaves separate backups intact. Delete those through Files. An in-place APK update retains the existing cache.

## Privacy and physical acceptance

Camera preview starts on request. Zoom sharing, IRIS streaming and clip uploads are separate actions. Clips use app-private temporary storage and are deleted after capture with startup cleanup for interrupted sessions. Translation requests leave the device. Provider results and associated media [may remain for 30 days](https://docs.sign-speak.com/guides/jobs). Pausing cannot undo an upload or recall delivered speech or chat. Participants and Zoom may save meeting content. Use only permitted material. No app transcript history or content logging is intended. Use a qualified interpreter for high-stakes conversations.

1. With two consenting participants, join a test meeting hosted under the developer account. Confirm video and speech start off. Check denied permissions and typed input.
2. Enable synthesized speech with an offline English voice. Verify the remote participant hears one confirmed phrase, no ambient microphone and no interim text. Check pause and host mute.
3. Confirm Everyone before posting. Verify exactly one correct message on the other client. Restrict chat to host only, then disable it. Both public send controls must be unavailable. Reconnect and verify no replay.
4. Share the front camera. Check orientation and framing remotely. Verify stopping sharing and backgrounding cut the video feed.
5. With permission, sign two phrases separated by rest after one Start live. Check private interim text, queued finals, stop-to-final timing, pause during signing and no stale speech after resume. Verify host mute, then opt in and confirm one audible final in another Zoom client. Repeat in manual clip mode. Check correction, re-sign, failure, pause and simultaneous video. Note latency and SDK error codes without recording content. Repeat with TalkBack, large text and dark mode. No test passes solely because the app builds.
6. Verify iPhone separately using macOS, Xcode 26+, signing and a physical device. Simulator layout checks cannot establish media support.

## Promotion and deployment

Open PRs from feature branches into development, then development into staging, then staging into main. Use merge commits for promotion. The workflow checks the source repository and branch for promotions. On staging and main pushes it also requires the pushed SHA to match a merged PR from the preceding branch before running the build and deployment jobs. If GitHub has not indexed the merge yet, rerun the workflow. The workflow runs mock checks, builds a versioned ARM64 debug APK and checks unsigned release compilation for main. Run `git config --local core.hooksPath .githooks` on new clones without existing hooks for local direct-push protection. This is bypassable. The current private repository plan does not support GitHub rulesets. Require passing checks and review when available.

The web workflow deploys to separate Cloudflare Workers when the matching GitHub environment is configured. See [web deployment](web/README.md) for the enablement gate and provider secrets. Protect production approval and keep credentials out of PR jobs. Mobile store publishing remains disabled. Configure Android tester signing and macOS CI separately when ready. Keep a free judge build, an approved meeting and backend accessible through judging. Include a permitted, captioned demo of at most three minutes and private technical verification.

The original 0BSD LICENSE is unchanged. Third-party SDKs retain their own licenses.

## Camera and remote sign-in

After joining Zoom, choose **Share video**. With both mocks on, Zoom still receives your real front camera after consent and the sample stays local. Check visibility with another participant. The frame indicator only confirms the local SDK handoff.

Android defaults to the SignIt Supabase Edge Function. After installing the debug APK on the intended device, run `node backend/pair-device.mjs` once with an authorized USB phone and the ignored local provisioning file, then open SignIt. Android encrypts the device credential using a Keystore key. App updates preserve pairing. Uninstalling clears it. Zoom and Sign-Speak keys stay in Supabase Vault. No cable or PC is required for subsequent sessions. The function checks the paired device credential against its SHA-256 digest. Redeploy with a new digest to revoke access. USB remains an optional fallback. For a private hosted test, run Node with backend/server.mjs behind an HTTPS proxy that preserves Host, limits request size and rate, and blocks direct access to the origin port. Set SIGNIT_HOST to the public hostname without scheme or port, PORT to the private listener port, and SIGNIT_ACCESS_KEY to a randomly generated high-entropy access code of at least 32 characters in the host secret store. Keep Zoom and Sign-Speak credentials there. Use separate credentials per environment. Never expose the development listener. Select **Connection** in Debug controls and enter the trusted HTTPS URL and SignIt access code. These are held in memory until restart. This shared demo code grants access to provider usage, so rotate after testing and apply provider spending limits before wider distribution.

Choose **ASL · 45s** in Practice to replay [American Sign Language demo – Travis Dougherty](https://commons.wikimedia.org/wiki/File:American_Sign_Language_demo_-_Travis_Dougherty.ogv) by Fuzheado. The silent 640×360 MP4 and adapted captions are licensed under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). Playback captions are scripted. Only a separately confirmed live request uploads the selected clip. The mock Flutter suite checks the bundled file, A–Z timeline, interim and final text, and upload confirmation without provider calls.
Run `./test-offline.ps1` from Windows PowerShell after Flutter setup. Use `-Flutter` and `-FFmpeg` for local executable paths. This runs backend and mock app tests plus full video decoding when FFmpeg is installed. No phone, Zoom meeting or IRIS credits are needed.
