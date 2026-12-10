import assert from "node:assert/strict";
import test from "node:test";
import { createVoiceUndo, VOICE_UNDO_MS, type VoiceUndoHost } from "../shared/forms/voice-undo";

function fixture(initial: { state: string; recording?: { blob: Blob; duration: number } | null }) {
  const log: string[] = [];
  let clock = 1_000;
  const timers = new Map<number, { at: number; run: () => void }>();
  let nextTimer = 1;
  let notice: { restore: () => void; expire: () => void } | null = null;
  const host: VoiceUndoHost = {
    state: () => initial.state,
    lastRecording: () => initial.recording ?? null,
    pauseCapture: () => log.push("pause"),
    resumeCapture: (ms) => log.push(`resume:${ms}`),
    invalidateTranscription: () => log.push("invalidate"),
    hide: () => log.push("hide"),
    discard: () => { log.push("discard"); undo.clear(); },
    transcribe: (_blob, duration) => log.push(`transcribe:${duration}`),
    commitText: (text) => log.push(`commit:${text}`),
    notify: (actions) => { notice = actions; log.push("notice"); },
    dismissNotice: () => { notice = null; log.push("dismiss"); },
    now: () => clock,
    setTimer: (run, ms) => { const id = nextTimer++; timers.set(id, { at: clock + ms, run }); return id; },
    clearTimer: (id) => { timers.delete(id as number); },
  };
  const undo = createVoiceUndo(host);
  const advance = (ms: number) => {
    clock += ms;
    for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.run(); }
  };
  return { undo, log, advance, notice: () => notice, timers };
}

test("cancelling a recording pauses it, shows a notice, and Restore continues the same recording", () => {
  const f = fixture({ state: "recording" });
  assert.equal(f.undo.cancel(), true);
  assert.deepEqual(f.log, ["pause", "hide", "notice"]);
  assert.equal(f.undo.suspended()?.kind, "capture");
  f.advance(2_500);
  f.notice()!.restore();
  // The paused seconds are reported so they do not count as recorded time.
  assert.deepEqual(f.log.slice(3), ["resume:2500"]);
  assert.equal(f.undo.suspended(), null);
  assert.equal(f.timers.size, 0, "the safety timer is cleared");
  // A late expiry (toast closing after the click) must not discard the restored recording.
  f.notice()!.expire();
  assert.ok(!f.log.includes("discard"));
});

test("without Restore the recording is really discarded when the notice expires", () => {
  const f = fixture({ state: "recording" });
  f.undo.cancel();
  f.notice()!.expire();
  // The real discard also closes the (already expiring) notice.
  assert.deepEqual(f.log, ["pause", "hide", "notice", "discard", "dismiss"]);
  // Restore after discard does nothing.
  f.notice()?.restore();
  assert.ok(!f.log.some((entry) => entry.startsWith("resume")));
});

test("the safety timer releases the microphone even if the notice never reports back", () => {
  const f = fixture({ state: "recording" });
  f.undo.cancel();
  f.advance(VOICE_UNDO_MS);
  assert.ok(!f.log.includes("discard"));
  f.advance(1_000);
  assert.equal(f.log.at(-1), "dismiss");
  assert.ok(f.log.includes("discard"));
});

test("cancelling during transcription keeps the audio and Restore transcribes it", () => {
  const blob = new Blob(["audio"]);
  const f = fixture({ state: "transcribing", recording: { blob, duration: 12 } });
  f.undo.cancel();
  assert.deepEqual(f.log, ["invalidate", "hide", "notice"]);
  f.notice()!.restore();
  assert.equal(f.log.at(-1), "transcribe:12");
});

test("a recognizer that ended during the undo window still restores its text", () => {
  const f = fixture({ state: "recording" });
  f.undo.cancel();
  assert.equal(f.undo.captureEnded("  hello world "), true);
  f.notice()!.restore();
  assert.equal(f.log.at(-1), "commit:hello world");
  // Not suspended: an ending recognizer is handled normally.
  assert.equal(fixture({ state: "recording" }).undo.captureEnded("x"), false);
});

test("nothing restorable yet (microphone still starting) discards immediately without a notice", () => {
  const f = fixture({ state: "permission" });
  assert.equal(f.undo.cancel(), true);
  assert.deepEqual(f.log, ["discard"]);
  assert.equal(f.notice(), null);
});

test("an outside discard (chat switch, new recording) closes the notice", () => {
  const f = fixture({ state: "recording" });
  f.undo.cancel();
  f.undo.clear();
  assert.equal(f.log.at(-1), "dismiss");
  assert.equal(f.undo.suspended(), null);
  assert.equal(f.timers.size, 0);
});
