# SignIt meeting options and cost model

Checked December 18, 2026. USD examples exclude taxes and existing equipment, internet and organizer subscriptions. No new services were purchased or provisioned.

**Recommendation.** Keep the current human-operated Zoom client for the first proof. Test Teams next with one organizational meeting and one SignIt guest. Leave Google Meet out of the integrated-provider list until it offers a supported live input and output path. Opening a meeting link in an external app does not give SignIt access to that app's microphone, video or chat.

## Google Meet after January 15

Google's [November 30 notice](https://developers.google.com/workspace/meet/release-notes) ends the Meet Media API on January 15, 2027. Existing preview participants have a transition period. Google recommends the [Meet REST API](https://developers.google.com/workspace/meet/api/guides/overview) for meeting workflows, including post-call artifacts. The [Meet Add-ons SDK](https://developers.google.com/workspace/meet/overview) remains available for a collaborative interface inside Meet. Neither is documented as a replacement for continuous video ingestion and generated audio transmission. I found no announced like-for-like replacement.

A link launcher and manual copy/paste handoff would avoid new integration charges but require a context switch and separate camera access. Do not promise simultaneous access on a phone. Browser automation and unapproved capture are excluded.

## Microsoft Teams

The most practical candidate is [Azure Communication Services guest interoperability](https://learn.microsoft.com/en-us/azure/communication-services/concepts/interop/guest/capabilities). One signer joins a supported Teams meeting inside SignIt. Other participants stay in Teams. The signer needs no separate Teams license for the guest route. The host needs a compatible organization meeting and must allow guest admission. Personal Teams meetings and end-to-end encrypted meetings are unsupported on this route. Channel meetings lack guest chat. Test a scheduled, non-channel work or school meeting first.

1. With approval, provision an ACS resource. The backend authenticates the tester and issues a short-lived ACS identity token for calling and chat. No Azure resource keys in Flutter. Validate the meeting link, never log it, and treat admission, rejection and waiting as separate states.
2. Use native Calling SDKs for Android then iOS, plus [Teams meeting chat](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/chat/meeting-interop). Verify the remote video renderer, roster, captions where enabled, chat scope and lobby behavior.
3. Prove an offline synthesized phrase reaches regular Teams through [custom outgoing audio](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/voice-video-calling/get-started-raw-media-access). Verify simultaneous local camera fan-out to Teams and IRIS. Microsoft documents raw media generally. Its operation together with Teams guest interop on each mobile platform remains a device-test gate.
4. Only then add a Teams choice to the shared Flutter join screen. Share consent, review and delivery state. Keep platform tokens, media and host-policy handling separate. Never send other participants' video to IRIS by default.

A [Teams media bot](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/calls-and-meetings/requirements-considerations-application-hosted-media-bots) requires substantially more infrastructure, including Windows Server on Azure for production and a .NET media component. No fixed free production cost is established.

### Teams usage examples

[Microsoft's guest pricing](https://learn.microsoft.com/en-us/azure/communication-services/concepts/pricing/teams-interop-pricing) bills each ACS participant $0.004 per minute, including lobby and hold, plus $0.0008 per sent chat message. Received chat is free. Ordinary Teams participants do not add ACS minutes. Speech uses the same connection. Multiply by the number of SignIt participants and add recognition and hosting separately.

| One SignIt guest | Chat messages sent | ACS subtotal |
|---|---:|---:|
| 5-minute proof | 5 | $0.024 |
| 30-minute call | 10 | $0.128 |
| 60-minute call | 20 | $0.256 |
| 100 one-hour calls | 2,000 | $25.60 |

[Azure's free account](https://azure.microsoft.com/en-us/pricing/offers/ms-azr-0017g/) offers eligible new customers $200 for 30 days on most services. Confirm regional eligibility, account verification and ACS coverage before provisioning. No permanent free ACS calling allowance is assumed. The stock Teams client has no incremental ACS fee, but doesn't supply the custom audio path by itself.

## Zoom and shared costs

| Component | Cost and limits |
|---|---|
| Current Zoom meeting client | No new paid service was provisioned for the host-account test. Existing host plan and meeting limits apply. [External meetings require separate review and authorization](https://developers.zoom.us/docs/meeting-sdk/auth/zak/). |
| Stock Zoom plus a companion | [RTMS](https://developers.zoom.us/docs/rtms/meetings/video-single-stream/) can select a consenting signer by participant ID. [Basic accounts are unsupported](https://developers.zoom.us/docs/rtms/troubleshooting/). A Zoom staff [video-only rate](https://devforum.zoom.us/t/rtms-developer-pack-pricing-for-business-account/144203/2) is $0.01/min without transcription, or $0.60/hour plus subscription requirements. Confirm current [Developer Pack](https://zoom.us/pricing/developer) rates. RTMS alone cannot speak back. A visible [authorized participant](https://developers.zoom.us/docs/meeting-sdk/auth/obf/) for output adds review, hosting and identity requirements. No bot or automatic monitoring was enabled. |
| IRIS 5 | The [hackathon rules](https://www.sign-speak.com/hackathon/rules) provide $100 credit at activation. The [usage endpoint](https://docs.sign-speak.com/api-reference/usage/get-usage-and-quota) reported a 36,000-second input quota with zero used when checked. That is a 600-minute quota, not a confirmed dollar conversion. No reliable public per-minute price was found. Measure usage before and after a consented test and confirm the portal's rate before extrapolating. |
| Backend | Current USB service costs $0 extra and needs the computer. [Render Free](https://render.com/docs/free) advertises 750 hours per workspace per month, with sleep after 15 idle minutes. Cold starts, bandwidth and quota limits matter for judging. Before hosting, add access control, per-user usage caps and HTTPS. Never expose the USB server directly. |
| Device voice and storage | Offline Android TTS and encrypted local backups require no additional paid API. Backup files must be kept separately before uninstalling. Existing Android equipment is sufficient for development. iOS hardware, macOS runner and distribution costs are excluded pending an actual test route. |

A zero-new-spend test today is a short Zoom meeting under the developer account using the existing phone, local server, offline TTS and available IRIS credits. No full three-platform, permanently free integration has been verified.
