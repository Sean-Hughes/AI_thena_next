# Learner demo: motion continuity plan

Status: **Stages 1–4 are approved for release, including the optional microinteractions.** Last updated 1 October 2026. This is a handoff note for future work, including after chat compaction. Sean authorized step-by-step implementation and has now asked for all accepted local changes to be published to GitHub and Vercel. Verify the current commit and deployment before claiming a particular release is live.

## Optional microinteractions accepted for release

The two "Choose how to work" cards retain their existing selected background, border, and "Current" badge. A small teal indicator moves between them on selection: a short line below the cards on desktop, or beside the cards on narrow screens. The existing progress-review card gets a 220 ms downward reveal only when a newly generated review appears, not when an earlier one is restored or the learner returns from the work tab. Neither changes navigation, review content, API calls, coach behavior, or the review's position beside its originating chat turn. Both become immediate under reduced-motion preferences.

## Current review point: owl waiting-to-reply handoff

The latest local change renders the waiting dots *inside the same coach bubble* that later holds the reply. The owl avatar, bubble position, and thought-trail cue no longer disappear and remount in a separate row when the first text arrives. The dots swap for streamed text with a 160 ms soft entrance; reduced-motion users get an immediate swap. Voice-mode replies remain hidden until playback actually begins. This was visually checked on the local learner page at a narrow viewport using a quick assignment-orientation turn; the reply bubble remained aligned with its owl. Sean asked to publish this stage before moving on. No model, audio, or conversation logic was intentionally changed in this Stage 3 UI pass.

## Historical decision: transcription and spoken-reply latency

This section records the earlier Fish-era tests. The current speech provider and release state are stated in Rehydration and repository caution below.

Sean compared the same recorded clips across GPT-4o mini Transcribe, Grok STT, and Fish Transcribe-1 in a development-only benchmark at `/demo?view=learner&transcriptionBenchmark=1`. All three produced similar words and similar roughly 1.6-second response times on the final clip. As of 25 September 2026, Vercel lists Grok STT at $0.10/hour, Fish Transcribe-1 at $0.36/hour, and OpenAI estimates GPT-4o mini Transcribe at $0.003/minute (about $0.18/hour). Sean chose the least expensive tested option, **Grok STT**, as the app's normal transcription model. The obsolete `compareTranscription=1` voice-turn sidecar was removed; it no longer doubles transcription calls. The benchmark page remains development-only and deliberately makes three billable transcription requests per comparison.

Normal voice-turn timing with Grok showed transcription at 1.18–2.00 seconds, coach replies at 0.21–3.89 seconds, and Fish speech generation/download at 3.09–4.54 seconds across three turns. Two 0.2-second coach turns likely used a fast configuration response; do not treat them as representative model-generation speed. The current Vercel Gateway speech path returns a whole audio file, so the app cannot simply play a provider stream through that path.

Sean tested a local sentence-chunk variant of Fish playback. It waits for the *complete, validated* coach response, splits at a sentence boundary when suitable, requests the first thought and remainder concurrently through the existing Gateway-backed Fish route, and plays them sequentially. The three test turns reached first Fish audio in 1.39–1.68 seconds; the timing panel reported no measurable inter-chunk gap. Sean said it felt natural and approved sentence-chunk playback. Short replies without a suitable boundary still use one request. The speech-route request limit was raised to 40 per 10 minutes because a normal voice turn may make two calls. The development-only `/demo?view=learner&voiceTiming=1` panel shows the last three phase timings. For a diagnostic comparison only, `fullVoice=1` restores whole-file playback in development; `fastVoice=1` is obsolete and ignored. The later Gemini Erinome implementation kept sentence chunks and replaced Fish as the speech provider.

## Prior Stage 2 review record: voice conversation

The sequence below records earlier review points. The latest decision above supersedes older statements about the current transcription default, whole-file speech, and outstanding Stage 2 review.

The speech-wave button still starts the existing in-composer voice conversation; no modal or new menu was added. A stable status line names permission, listening, transcribing, coach thinking, preparation of the spoken reply, actual playback, or error. The live waveform stays in the same place during listening and settles to a quiet line in later phases; it does not pretend to visualize the coach's audio. “End voice conversation” remains anchored at the right; “Done speaking” appears on the left only while listening, and “Try again” takes that place on error. The action row wraps on narrow screens. Phase labels enter over 180 ms and waveform changes over 200 ms, with a reduced-motion fallback.

Sean then noticed that the full coach text appeared before the voice, making the voice feel slow. The local voice-first refinement holds the latest coach bubble in the existing owl waiting state while the text is generated and the audio is prepared. It reveals the written transcript when playback actually starts, or immediately if playback fails or the conversation ends. The “speaking” label is now tied to `audio.play()` succeeding, not to the start of the speech API request. Silence no longer ends a turn; the learner chooses “Done speaking.” A 30-second recording safety cap ends and processes a turn if the learner has not tapped Done speaking. This is a UX and turn-taking change, not yet streaming TTS. The audio still comes from the existing whole-file Fish request through Vercel AI Gateway.

The listening state was inspected in the local browser, and the session was ended without a paid transcription call. Sean should test at least one real manual turn through transcribing → thinking → preparing audio → speaking and comment on the continuity before Stage 3 begins. The exact latency of each service has not been measured; do not claim that the voice-first visual change alone shortens the audio API response time.

After Sean reviewed a spoken exchange, he found the full-size “coach is speaking” panel competed with the separate reply bubble. The local follow-up now keeps one focal point: the coach's thinking/preparing label lives beside the owl's waiting indicator, and the active audio control lives within the coach's reply bubble while playback runs. The composer contracts to a quiet “Voice conversation on” row with End during the coach turn, then expands to the recording controls for the next learner turn. No transcript is duplicated in the composer and no word-level synchronization is claimed. This change is local and still awaits Sean's review.

Sean then asked for a more ChatGPT-like interruption path, but found a labelled Stop speaking button too busy. The approved first implementation step is a single square stop icon in a 44px circular target at the lower-right of the active coach reply, with an accessible “Stop speaking” name and hover title. It replaces the visible “Speaking” label and exists only while audio plays. Tapping it pauses the current audio and resolves that playback wait without ending voice mode or deleting the written reply; the next loop begins listening. “End voice conversation” remains a separate control in the composer. This is implemented locally for Sean to test before latency or hands-free changes. The existing manual “Done speaking” turn ending and 30-second recording safety cap remain unchanged.

The next local latency step adds development-only timing to a completed spoken turn: transcription, coach reply, Fish speech generation plus download, browser playback startup, and total time from the end of recording to audible playback. It logs no transcript or credentials, and changes no learner-facing UI or provider routing. The current Vercel AI Gateway speech-model interface returns a complete base64 audio file; it does not expose streaming audio chunks. Fish's direct WebSocket API could stream chunks, but adopting it would require a separate Fish credential and change the single-Gateway-key billing approach. First measure one or more real turns, then decide whether the delay is mainly the coach or speech stage before considering a more consequential architecture change. Do not claim a latency improvement from instrumentation alone.

Sean's first measured turn was 4,215 ms transcription, 3,070 ms coach, 3,406 ms speech generation/download, 37 ms playback startup, and 10,727 ms total to voice. An earlier local A/B test of Gemini 3.5 against GPT-4o mini produced 3,061 vs 1,020 ms and 3,905 vs 1,840 ms, with identical or near-identical short transcripts. The old `compareTranscription=1` flag and its extra voice-turn call have since been removed. A separate development-only benchmark now compares GPT-4o mini, Grok, and Fish without invoking the coach or speech generation. See the latest decision above for the selected default.

Important source finding: official OpenAI documentation schedules `gpt-4o-mini-transcribe` for removal on 26 February 2027 and points to `gpt-transcribe` or `gpt-live-transcribe` as replacements. This reinforces the decision not to make GPT-4o mini the durable default. The first-sentence spoken-reply prototype was subsequently implemented, tested, and accepted as noted above.

## Current review point: recorded dictation

The approved refinement keeps one composer control area through microphone permission, live recording, and transcription. When no draft exists, recording replaces the otherwise empty text area with a clear “Recording” label and the live waveform. The × and ✓ are equal-sized controls; their accessible names distinguish discard from finish-and-transcribe. A pre-existing typed draft remains visible. The waveform settles into a low, quiet line while transcription runs; the transcript then returns to the editable composer. The ordinary toolbar and recording controls expand/collapse over about 200 ms. Reduced-motion users get immediate state changes. The transcription notice refers to the send arrow.

| State | Visible cue | Available action | Next state |
| --- | --- | --- | --- |
| Idle | Normal composer with microphone and speech-wave controls | Type, dictate, or start voice conversation | Requesting permission or another chosen action |
| Requesting | Reserved waveform area and permission status | Cancel | Recording, idle, or an error notice |
| Recording | Live waveform, recording dot, × and ✓ | Discard or finish for transcription | Idle or transcribing |
| Transcribing | Same waveform area settles; processing status remains visible | Cancel | Editable draft or an error notice |
| Draft ready | Transcript appears in the existing textarea; send arrow is available | Edit, send, or discard text manually | Normal conversation |

The refined recording state was visually inspected locally in the browser, including the equal-sized controls and collapsed empty draft. Automated tests, targeted lint, typecheck, and production build passed. No paid transcription call was made during this refinement. Sean should test the real record → transcribe → edit flow and comment on the feel before Stage 2 begins. No audio capture, API routing, privacy, or explicit-send behavior was intentionally changed.

## Purpose and decision

Use motion to make cause and effect clearer for a first-time learner: what they clicked, what the app is doing, and what they can do next. The reference was a user-supplied Twitter prompt for a highly choreographed, single-shape UI motion reel. Borrow its ideas of visual continuity, restrained morphs, direct manipulation, and clear state changes. **Do not copy its seven-bar sequence or treat the prompt as product requirements.** The live app is event-driven, not synchronized to a song.

Sean's desired end state is a natural text-and-voice conversation with the AI coach. We are developing its parts sequentially and checking each one before proceeding. Motion must support that experience, not become a separate showcase.

## Current product baseline and boundaries

- The learner demo is at `/demo?view=learner`. Its main UI is in `src/app/demo/assignment-demo.tsx`.
- Recorded dictation is implemented in `src/components/chat/recorded-voice.tsx`: microphone permission, recording with a waveform, batch transcription, and an editable draft. The learner explicitly sends the text afterward. Do not turn dictation into automatic sending.
- The separate speech-wave control starts an in-composer voice conversation. `src/components/chat/voice-conversation.tsx` currently has `permission`, `listening`, `transcribing`, `thinking`, `speaking`, and `error` phases. Keep the interaction in the composer; do not reopen a modal or voice menu.
- The owl already appears beside the coach's three-dot waiting indicator (`src/components/chat/typing-indicator.tsx`) and beside coach replies. The waiting bubble now has a small thought trail. Preserve those identities.
- The send control is an upward-arrow button shown only when the draft contains text. Enter sends; Shift+Enter adds a line. Preserve clear keyboard and screen-reader behavior.
- The initial welcome was shortened so the starter buttons do the work of offering routes into the conversation. Do not repeat those routes in an animated introduction.
- `Ask a question or explore an idea` and `Get feedback on my work` are distinct learner modes. `Review my progress` is a separate action.
- The current palette, owl artwork, and typographic system are established. The reference prompt's black-and-white/Geist aesthetic is not a mandate to rebrand them.
- A small existing copy mismatch worth fixing when the dictation surface is touched: the transcription notice says “choose Send,” though the visible control is now an upward arrow.

## Candidate motion, in priority order

1. **Recorded dictation — visually accepted.** The microphone action visibly leads to recording in the same composer; the waveform settles into a brief transcription state, then the editable text appears in place. Cancel, confirm, empty-audio, permission-denied, and failure states must remain obvious. This is visual continuity, not a change to audio or sending behavior. A real end-to-end transcription check is still useful.
2. **Voice conversation — accepted locally.** The speech-wave action leads into the existing in-composer listening area. The same area changes legibly through listening, transcribing, coach thinking, and coach speaking, with clear stop/end controls and readable status text throughout. Do not conceal latency with a fake animation or make a control switch its meaning under the pointer.
3. **Owl waiting to reply — accepted for release.** The thought bubble and eventual reply now share one bubble beside the owl. A short transition replaces the three dots with the first text; streamed text remains readable and does not overlap exiting dots.
4. **Mode selector and progress review — approved for release.** A restrained selection-indicator movement and brief review-card reveal are implemented. Keep either only while it improves comprehension.
5. **Instructor charts, tooltips, and audio scrubbing — defer.** They are separate interaction problems, not reasons to expand this learner-composer pass. Scrubbing only becomes relevant if the product offers user-controlled audio playback.

## What we are deliberately *not* importing

- No 120-BPM beat grid, soundtrack, autoplay loop, camera zoom, or cursor choreography in the live app. Those belong to a possible future promotional film.
- No single shape morphing into unrelated controls across the page. Stable location, labels, and control identity matter more than continuity for its own sake.
- No decorative bounce, particle bursts, glow, gradients, or prolonged transitions. Do not make learners wait for motion before they can act.
- No new animation library until a small native CSS/React implementation proves insufficient. Avoid `will-change` on scaled text or other optimizations that degrade rendering.

## Step-by-step implementation plan

Each major change is a separate review point. Sean authorized step-by-step work, not an unattended implementation of every stage. Stop after each major change for his reaction before proceeding.

1. **Capture a baseline.** Inspect the current desktop and mobile learner composer in idle, recording, transcribing, error, voice-conversation, waiting, and reply states. Record screenshots or a short local capture where practical. Check reduced-motion and keyboard behavior. Avoid paid model calls when a mocked response can exercise a UI state.
2. **Specify motion tokens and state transitions.** Make a small state map for each control: trigger, visible label, shape/size change, cancel or interrupt action, and next state. Use short, restrained transitions (initial design target roughly 120–220 ms, with at most a tiny overshoot); real loading duration remains determined by the service. Define an immediate/no-motion version for `prefers-reduced-motion`.
3. **Prototype only the dictation path.** Reuse the existing composer and waveform. Make recording → transcription → editable draft feel continuous without changing recording, privacy, API, or explicit-send semantics. Review the prototype with Sean before extending the approach.
4. **Apply the approved pattern to voice conversation.** Animate between existing in-composer phases without a modal. Preserve readable status text, accessible controls, error recovery, permission handling, and the ability to end the conversation at any time. Check that animation cannot delay or interrupt audio or transcript handling.
5. **Refine the owl waiting-to-reply handoff.** Keep the owl and bubble position stable. Crossfade or softly replace dots with the first response only if streaming remains readable, including for long and fast replies. Avoid a second duplicated bubble during the transition.
6. **Evaluate optional microinteractions.** Only then consider a mode-selection slide or progress-review expansion. Keep each only if a first-time learner can more easily tell what changed and where to act.
7. **Verify and release each approved stage.** Check desktop/mobile layouts, touch and keyboard targets, screen-reader labels and live regions, reduced motion, cancellation/error paths, long text, slow networks, and performance. Run targeted tests, lint, typecheck, and production build; visually review before publishing. Get Sean's reaction to the actual interaction, not just a motion mockup.

## Acceptance test for any motion change

A first-time learner should be able to say: “I know whether the app is listening, transcribing, thinking, speaking, or ready for my next action.” The movement should help them follow that change without requiring them to notice or understand the animation itself. If removing the animation leaves the state unclear, fix the label or control first. If the animation does not improve clarity, leave the surface still.

## Tooling and access

For this plan and the first in-app prototype, the current workspace has the needed source-editing, build/test, and browser-inspection tools. No additional account access or new API key is needed to start the UI work. Real microphone and voice testing will need an available microphone, browser permission, and the project's existing service configuration; use mocked media/network states for automated visual checks where possible.

FFmpeg is installed locally, but Python `numpy` and Playwright are not currently installed. They are **not needed** for this app plan. If Sean later asks for the separate music-synchronized 1440×1440 motion film described in the reference, assess its licensing, song, renderer, and dependencies as a new task.

## Rehydration and repository caution

Read this file with the current source before resuming. The accepted motion stages now include recorded dictation, voice-conversation continuity, owl waiting-to-reply handoff, and restrained mode/review microinteractions. Current speech uses Grok transcription and sentence-chunk Gemini 3.8 Flash TTS with Erinome. The demo tutor's model mix is Claude Sonnet 5.5 for substantial work and Claude Haiku 5.5 for lighter turns; it uses Vercel AI Gateway on production through OIDC and remains opt-in locally. The fast direct-Anthropic model for diagnostics and local fallback is also Haiku 5.5. Verify the deployed commit and model configuration before assuming any local model change is live. The older root `README.md` and `NEXT_PROTOTYPE.md` contain stale statements about repository/deployment ownership; verify live remotes and Vercel linkage rather than copying those statements. At the time of this note, the local repository had both `origin` (older `shughes-mp/AI_thena_next`) and `sean-hughes` (`Sean-Hughes/AI_thena_next`) remotes; current work was being pushed to `sean-hughes`, with `https://ai-thena-next.vercel.app/demo?view=learner` as the production learner URL. Recheck before any future push.
