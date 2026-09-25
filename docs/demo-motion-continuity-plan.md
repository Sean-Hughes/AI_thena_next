# Learner demo: motion continuity plan

Status: **Stage 1 (recorded-dictation UI) implemented and awaiting Sean's review.** Voice-conversation motion, the owl waiting-to-reply handoff, and optional microinteractions are not implemented. Last updated 25 September 2026. This is a handoff note for future work, including after chat compaction. Sean authorized step-by-step implementation, with a review of each major change before proceeding.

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

1. **Recorded dictation — implemented, review pending.** The microphone action should visibly lead to recording in the same composer; the waveform should settle into a brief transcription state, then the editable text should appear in place. Cancel, confirm, empty-audio, permission-denied, and failure states must remain obvious. This is visual continuity, not a change to audio or sending behavior.
2. **Voice conversation — worth doing second.** The speech-wave action should lead into the existing in-composer listening area. The same area should change legibly through listening, transcribing, coach thinking, and coach speaking, with clear stop/end controls and readable status text throughout. Do not conceal latency with a fake animation or make a control switch its meaning under the pointer.
3. **Owl waiting to reply — worth doing after voice states.** Keep the thought bubble and eventual reply spatially connected. A short transition may replace the three dots with the first text, but streamed text must remain readable and must not overlap exiting dots.
4. **Mode selector and progress review — optional.** A restrained selection-indicator movement or panel expansion may clarify navigation. Test whether it actually improves comprehension before adding it.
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

Read this file with the current source before resuming. Stage 1 is implemented but awaits Sean's experiential review; later stages remain proposals. The older root `README.md` and `NEXT_PROTOTYPE.md` contain stale statements about repository/deployment ownership; verify live remotes and Vercel linkage rather than copying those statements. At the time of this note, the local repository had both `origin` (older `shughes-mp/AI_thena_next`) and `sean-hughes` (`Sean-Hughes/AI_thena_next`) remotes; current work was being pushed to `sean-hughes`, with `https://ai-thena-next.vercel.app/demo?view=learner` as the production learner URL. Recheck before any future push.
