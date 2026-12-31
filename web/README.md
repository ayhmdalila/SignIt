# SignIt for the web

The public, no-login web workspace is at [SignIt](https://signit-browser-demo.ayhmd.workers.dev/). It uses the Zoom Meeting SDK for Web and live Sign-Speak IRIS over WebRTC. The page can also run translation outside a meeting. Live service availability depends on the deployed secrets and provider permissions.

## What works and what needs verification

If an admitted IRIS session disconnects while the browser is online, SignIt pauses speech and retries once after two seconds. The retry may consume additional IRIS minutes. Pause cancels the retry. If the retry fails or the browser is offline, start translation again when the connection is ready.

The web app includes meeting links and IDs, an optional name, encrypted local rejoin history and password-protected backup, camera consent, 15 fps IRIS streaming with aspect-preserving rotation, interim and final text, editing, re-signing, typing, reviewed chat, pause, opt-in automatic speech, settings, usage estimates and optional Zoom captions. Chat defaults to Everyone. When Zoom supplies the participant list, the signer can select a participant and review the audience before sending. A departed recipient remains unavailable until the signer chooses again. Zoom enforces host chat permissions. The Zoom SDK renders participant video, audio and chat. Desktop gallery view displays up to four videos per screen. Zoom controls its own subscriptions and pinning, so the app cannot guarantee the Android app’s exact four-stream bandwidth behavior.

When realtime access is unavailable, the signing camera offers a short clip fallback. Record up to 10 seconds, review locally, then consent and choose **Translate clip**. Discarding never starts an upload. The browser must support MP4 recording. This fallback does not detect signing automatically and uses a separate paid IRIS 5 request. An upload already sent may continue processing after cancellation. Mock tests cover capture state and the server request path. One live local endpoint test returned a translation and reported 2.4 seconds of input. Device-specific MP4 recording remains unverified.

On December 31, 2026, the public IRIS path returned activity, interim and final events from a licensed ASL sample. It reported 4.4 seconds of input and a 1.1-second preview time. Both Zoom SDK views initialized in headless Chrome. A local web client joined a dedicated Zoom meeting after host admission, produced a reviewable phrase from mock input, and sent a message that appeared in the native host's chat. The deployed web client also joined after host admission. Its chat delivery still needs verification in the deployed environment. No IRIS session was opened for the Zoom tests. The public UI smoke test passed. Camera transmission and shared speech still need an end-to-end test. The web client waits for Zoom to report an in-meeting, non-held participant before enabling meeting actions.

The participant camera browser supports horizontal swipes, previous and next controls, and Zoom pin requests. Choose **Show page in Zoom** or navigate to another page to request its cameras. Pinned participants stay on each page. If Zoom rejects multiple pins, SignIt attempts to restore the previous pins and shows an error. Zoom renders the actual video and determines whether multiple pins are permitted. Desktop users can request gallery or speaker view in the meeting controls. Mobile starts in Zoom’s gallery view where supported, and its View menu controls the layout. Browsing requests pins, which does not directly subscribe to or unsubscribe from video streams. Pin and gallery behavior still need a real meeting test.

Meeting speech is generated on the SignIt page. Enable the local English voice under Set up speech, then use Zoom’s Share control to select the SignIt tab with audio on supported desktop browsers. Confirm the shared tab in SignIt. The first setup downloads a public English model. Tab audio sharing still needs an end-to-end meeting test and is unavailable in mobile browsers. Optional device playback can be audible nearby and may be suppressed by Zoom. The web SDK does not expose the native Meeting SDK’s external microphone or custom video input, so rotation affects the IRIS stream and preview only. Use Zoom’s camera control for meeting video.

The call workspace has a reversible Simplified view. Live signing, phrase review, Speak, Send, Both and opt-in automatic speech and chat remain available. Automatic chat requires confirmation of the audience and stops on errors or audience changes. Pause stops automatic output.

Mobile browsers use the Zoom client view in a full-screen meeting workspace with separate Camera, Translation, Details, Settings and Usage controls. Desktop uses component view. Failed joins can be retried with a passcode in the workspace. Joining, device audio and camera behavior still need testing on actual devices with Zoom credentials.

SignIt forwards the invitation’s `pwd` value to the web SDK and allows a plain passcode override. Acceptance of an encrypted invitation password by the web SDK remains unverified. If Zoom rejects it, enter the plain passcode from the invitation. Meetings outside the SDK developer’s account can require Zoom app review and user authorization or an approved anonymous-join exception. Host settings can also require authentication or block chat. A no-login interface cannot bypass these restrictions. See [Zoom authorization](https://developers.zoom.us/docs/meeting-sdk/auth/), [guest approval](https://developers.zoom.us/docs/meeting-sdk/auth/guest/) and the [Zoom password guidance](https://devforum.zoom.us/t/decoding-the-web-url-pwd-for-the-web-sdk/43978).

Teams opens separately. Its timer and message counter are manual estimates. SignIt cannot observe or send media to the Teams app from this browser. Credits are illustrative, free top-ups only. The estimates use the same illustrative rates as the Android app and exclude detection cost. They are not provider prices or bills.

IRIS usage updates are counted once from the provider’s cumulative input seconds. When no report arrives, SignIt estimates recognition from connection time and labels the session as unreported. Detection time and older recognition estimates remain separate. Reports can be incomplete after a disconnect. The translation view shows signing, finishing and measured preview or final timing when IRIS supplies the corresponding events.

Debug inputs are off by default. Enable Debug in Settings to choose practice video and simulated transcription independently on launch. Debug settings can also disable SignIt’s signing camera and IRIS, speech, or chat sending. Turning Debug off restores these outputs. Zoom’s own meeting controls remain available. Simulated transcription never calls IRIS. Live recognition with a practice video still uses provider credits. Debug text requires an extra confirmation before meeting actions.

Incoming private messages and messages with an unknown audience stay hidden until explicitly revealed. Public messages display normally when the SDK identifies them as public. Messages are held in memory during the meeting.

## Privacy

Joining or rejoining opens a private preview and consent step. Camera preview is optional, requests no microphone, and is released before Zoom starts. Preview frames remain local. Zoom meeting sharing and IRIS consent are controlled separately. A denied camera permission does not prevent joining.

Camera video goes to Sign-Speak only while live translation is active. Zoom and participants may record or retain meeting content under their own settings. The app does not save raw video or transcripts. Meeting history is opt-in and encrypted with a browser-local key. Clearing browser data removes it. Export a password-protected backup before a reset and import it afterward. The backup password cannot be recovered.

Usage and preferences stay in local browser storage. Public access can consume Sign-Speak credits. Cloudflare’s rate limits are approximate per location and do not provide a hard spending cap. Set provider-side limits and monitor usage. Use an interpreter for high-stakes conversations.

## Local checks

Use Node 24 and pnpm 11.25.0. From `web` run `pnpm install --frozen-lockfile`, `pnpm test` and `pnpm build`. The build copies the pinned Zoom SDK and voice runtime into ignored static assets. Run `pnpm dev` for a local Worker preview. Camera access needs localhost or HTTPS.

Run `pnpm exec wrangler deploy --dry-run --outdir .wrangler/dry-run` to validate the Worker bundle and bindings without publishing or configuring provider secrets.

For browser UI smoke tests, run `node browser-smoke.mjs` with Chrome installed. Set `CHROME_PATH` if needed. Set `SIGNIT_TEST_CAMERA=1` for the local test-only camera lifecycle check. Set `SIGNIT_TEST_ZOOM_INIT=1` to initialize both Zoom SDK views without joining a meeting. Set `SIGNIT_TEST_SPEECH=1` to download the public voice model and verify local synthesis. Set `SIGNIT_TEST_URL` to test a deployed site. With that URL set, `SIGNIT_TEST_IRIS=1` runs one bounded live recognition test using up to eight seconds of the licensed sample. This consumes provider usage. The test logs event types and counts without transcript text.

For a local real Zoom acceptance test, use `node zoom-local-test.mjs --join` with the authorized test meeting's `join_url` and `password` supplied as one JSON line on standard input. Credentials must already be configured in the ignored backend environment file. This joins two participants and attempts a test chat. Run without `--live` to avoid IRIS usage. The separate `--iris-only --live` option runs one bounded live IRIS sample after mock checks and consumes provider usage. Do not put meeting passwords or provider credentials in commands, logs or source files.

For the deployed public app, run `powershell -NoProfile -ExecutionPolicy Bypass -File .\web\test-public-zoom.ps1` from the repository root. The script accepts the meeting ID and a hidden local passcode, joins two browser participants, and uses mock translations without calling IRIS. Start the test meeting as host and admit the participants if required. Add `-SendChat` only when you want the test to send one automated message to Everyone. Do not share the passcode in chat or put it in a command. The script clears its temporary environment settings after the test.

After the mock tests pass, `node clip-local-test.mjs --live` submits the licensed two-second Hello sample once through the clip endpoint. It consumes provider usage and prints only counts, status and reported seconds.

## Cloudflare deployment

For a local Windows deployment, authenticate Wrangler in the same Windows account that runs the provisioning script. After rotating the token, deploy the matching Supabase verifier first. Then run `backend/provision-web-gateway.ps1 -ConfigureCloudflare` followed by `backend/provision-web-gateway.ps1 -DeployWeb`. The latter checks Vault-backed signing before deploying the Worker. Cloudflare authentication and provider configuration are required. The DPAPI file stays local.

Run `node deployment-check.mjs https://your-worker.example` after deployment to check public assets, security headers, route validation and Zoom configuration. It sends an invalid meeting ID, so it does not mint a Zoom signature or start IRIS. A passing result does not prove a live meeting or recognition session works.

The Worker serves static files directly and invokes code for API routes. Free static asset requests are covered by [Cloudflare’s limits](https://developers.cloudflare.com/workers/platform/limits/). Provider credits and Zoom permissions are separate.

Configure Worker secrets through the Cloudflare dashboard or `wrangler secret put` without committing them. Set `SIGN_SPEAK_API_KEY` and `LIVE_ENABLED=true` for IRIS. Set `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET` and `ZOOM_ENABLED=true` for Zoom only after authorizing that destination. Use separate credentials and Workers for each environment. `pnpm deploy` deploys the current Worker. Do not put credentials in the client or commit local environment files.

Alternatively, keep Zoom credentials in the existing Supabase Vault. The separate `signit-web` Edge Function uses `backend/web-gateway.ts`, `backend/zoom-gateway.mjs`, `backend/web-gateway-key.mjs` and `backend/provider.mjs`. It checks a SHA-256 verifier for a random server token and signs participant tokens. JWT verification is off for this function because it authenticates the server token itself. The mobile function stays separate.

On the Windows account that will manage Cloudflare, run `backend/provision-web-gateway.ps1` to generate a DPAPI-protected token and its public verifier. If an existing token belongs to another Windows account, use `-Rotate` to replace it. Deploy the updated verifier and the other gateway files to `signit-web` before relying on the gateway. Authenticate Wrangler in that same account, then run `backend/provision-web-gateway.ps1 -ConfigureCloudflare` to set the Worker secret without printing it. Keep the DPAPI file local. Set the GitHub deployment environment variable `SIGNIT_ZOOM_GATEWAY_URL` to `https://<project-ref>.supabase.co/functions/v1/signit-web/zoom-web`. The workflow enables Zoom with that URL. Use separate gateway tokens and projects for separate environments. Run `backend/check-web-gateway.ps1` on the same Windows account to check signing without joining a meeting. Never place the token in the browser or source control.

GitHub Actions runs unit tests, builds and the local Chrome browser smoke test on PRs. The smoke test checks keyboard focus, accessible names, light and dark contrast, and test-only Zoom adapters without calling providers. Deployment runs on branch pushes only when the corresponding GitHub environment has `SIGNIT_WEB_DEPLOY_ENABLED=true` and the Cloudflare API token and account ID secrets. Configure production environment protection before enabling deployment. The Worker’s provider secrets are configured separately. Mobile store publishing remains disabled.

## Media and licenses

The bundled [Hello1](https://commons.wikimedia.org/wiki/File:Hello1.ogv) by E5SUON and [ASL demo](https://commons.wikimedia.org/wiki/File:American_Sign_Language_demo_-_Travis_Dougherty.ogv) by Fuzheado are adapted silent MP4 files under [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/). The original SignIt code remains 0BSD. Zoom SDK and voice runtime licenses accompany their distributions.
