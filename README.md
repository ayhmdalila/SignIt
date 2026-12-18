# SignIt
An iPhone and Android app that turns American Sign Language (ASL) into live speech and chat messages in existing Zoom meetings, without asking anyone else to install it.

## Prototype status

The pitch above describes the target. Before the IRIS 5 build window the repository contained that pitch, an empty ignore file and the 0BSD license. The Flutter shell, Kotlin integration, USB backend and tests are new. No community validation, live meeting, live translation, judge access or iPhone result is claimed here.

The first Android experiment uses a custom Zoom Meeting SDK UI, CameraX front preview and I420 video, an external microphone fed by English device TTS, and meeting-wide chat when permitted. Its mock recognizer corrects a simulated interim phrase. The Android gallery requests up to four remote Zoom video feeds for display only. In live mode, tap **Open camera**, then **Start signing** and consent. Tap **Finish** or wait up to ten seconds for IRIS 5 clip recognition. A camera preview alone sends nothing to IRIS. The server can mint a one-call WebRTC credential, but the mobile realtime transport, captions, iOS native bridge and keyboard are pending.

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

Choose **Practice without joining** for a local mock. Enable the simulated error on the home screen to exercise recovery. Live recognition requires both the server setting and the app switch. A mock phrase can reach a real Zoom meeting only through an explicit confirmation. Do not send test content to unsuspecting participants.

## Provider setup

* Create a [Zoom Marketplace General App](https://developers.zoom.us/docs/meeting-sdk/get-credentials/) under the host account and enable Meeting SDK under Embed. Keep development credentials in the ignored backend environment file. Set ZOOM_CLIENT_ID and ZOOM_CLIENT_SECRET once. Enter each meeting ID or Zoom link in SignIt. The backend issues a participant token for the requested meeting. Host from regular Zoom under that account. The Android app joins as a participant. Use the actual meeting passcode separately for protected links. External hosting needs separate review and authorization.
* Set SIGN_SPEAK_API_KEY and IRIS_MODE=live **only on the server** for the [IRIS 5 API](https://docs.sign-speak.com/). Restart after configuration changes. Test one authorized phrase before consuming more credits. The clip endpoint accepts MP4 up to 8 MiB and polls for the final translation. It never substitutes mock results.
* This listener is for a trusted development computer and phone only. Other local software can access it. Never tunnel, publish or bind it to a public interface. Stop with Ctrl+C and remove the USB mapping with `adb reverse --remove tcp:8787`. Release builds need HTTPS and a separately secured backend.

## Rejoining on Android

After reaching the Zoom waiting room or entering a meeting, SignIt remembers one meeting ID, display name and passcode encrypted with Android Keystore in app-private storage excluded from backup. Anyone using the unlocked device can rejoin. **Rejoin last meeting** returns to preview for confirmation. Use **Forget last meeting** beside it to delete the saved details. Before uninstalling, choose **Back up meeting** and save the encrypted file in Documents with a strong, unique passphrase. After reinstalling, use **Restore meeting** with that passphrase and file. Forgetting the local meeting leaves separate backups intact. Delete those through Files. An in-place APK update retains the existing cache.

## Privacy and physical acceptance

Camera preview starts on request. Sharing video to Zoom and sending a silent clip to Sign-Speak are separate actions. Clips use app-private temporary storage and are deleted after capture with startup cleanup for interrupted sessions. Translation requests leave the device. Provider results and associated media [may remain for 30 days](https://docs.sign-speak.com/guides/jobs). Pausing cannot undo an upload or recall delivered speech or chat. Participants and Zoom may save meeting content. Use only permitted material. No app transcript history or content logging is intended. Use a qualified interpreter for high-stakes conversations.

1. With two consenting participants, join a test meeting hosted under the developer account. Confirm video and speech start off. Check denied permissions and typed input.
2. Enable synthesized speech with an offline English voice. Verify the remote participant hears one confirmed phrase, no ambient microphone and no interim text. Check pause and host mute.
3. Confirm Everyone before posting. Verify exactly one correct message on the other client. Restrict chat to host only, then disable it. Both public send controls must be unavailable. Reconnect and verify no replay.
4. Share the front camera. Check orientation and framing remotely. Verify stopping sharing and backgrounding cut the video feed.
5. In live clip mode use an authorized signer. Check correction, re-sign, failure, pause and simultaneous video. Note latency and SDK error codes without recording content. Repeat with TalkBack, large text and dark mode. No test passes solely because the app builds.
6. Verify iPhone separately using macOS, Xcode 26+, signing and a physical device. Simulator layout checks cannot establish media support.

## Promotion and deployment

Open PRs from feature branches into development, then development into staging, then staging into main. Use merge commits for promotion. The workflow checks the source repository and branch for promotions, runs mock checks, builds a versioned ARM64 debug APK and checks unsigned release compilation for main. Run `git config --local core.hooksPath .githooks` on new clones without existing hooks for local direct-push protection. This is bypassable. The current private repository plan does not support GitHub rulesets. Require passing checks and review when available.

Deployment is explicitly skipped. Before enabling it, choose free HTTPS hosting, implement authenticated judge sessions and rate limits, reserve API credit, provision separate development, staging and production environments and protect production approval. Keep credentials out of PR jobs. Configure Android tester signing separately. The debug artifact is for engineering tests only. Add macOS CI when runner access and signing are ready. No store publishing. Keep a free judge build, an approved meeting and backend accessible through January 5, 2027 ET. Include a permitted, captioned demo of at most three minutes and private technical verification.

The original 0BSD LICENSE is unchanged. Third-party SDKs retain their own licenses.
