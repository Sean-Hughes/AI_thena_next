import { stripInternalTags } from "./attempt-tracker.ts";

const INTERNAL_TAG_NAMES = new Set([
  "MODE", "TOPIC_THREAD", "IS_GENUINE_ATTEMPT", "CHECKPOINT_ID",
  "CHECKPOINT_STATUS", "DIRECT_ANSWER", "QTYPE", "FEEDBACK_TYPE",
  "EXPERT_MODEL", "SELF_EXPLAIN_PROMPTED", "COGNITIVE_CONFLICT",
  "SOFT_REVISIT", "IS_REVISIT_PROBE", "KNOWLEDGE_SCOPE", "SOURCE_IDS", "NOTE",
]);

function normalizeLearnerText(value: string): string {
  return value.replace(/[\u2014\u2013]/g, " - ");
}

/**
 * Streams the learner-facing portion of a tagged tutor response while keeping
 * private metadata out of the UI, even when a tag occurs mid-sentence or is
 * split across model chunks. Text following a tag remains visible.
 */
export class LearnerVisibleStream {
  private pending = "";

  push(delta: string): string {
    if (!delta) return "";
    this.pending += delta;
    return this.drain(false);
  }

  finish(): string {
    return this.drain(true);
  }

  private drain(final: boolean): string {
    let visible = "";
    while (this.pending) {
      const opening = this.pending.indexOf("[");
      if (opening < 0) {
        visible += this.pending;
        this.pending = "";
        break;
      }
      visible += this.pending.slice(0, opening);
      this.pending = this.pending.slice(opening);

      const name = /^\[([A-Za-z][A-Za-z0-9_]*)/.exec(this.pending);
      if (!name) {
        if (!final && this.pending === "[") break;
        visible += "[";
        this.pending = this.pending.slice(1);
        continue;
      }
      if (name[0].length === this.pending.length) {
        if (final) this.pending = "";
        break;
      }
      if (this.pending[name[0].length] !== ":") {
        visible += "[";
        this.pending = this.pending.slice(1);
        continue;
      }
      const isInternalTag = /^[A-Z][A-Z0-9_]*$/.test(name[1]) || INTERNAL_TAG_NAMES.has(name[1].toUpperCase());
      if (!isInternalTag) {
        visible += "[";
        this.pending = this.pending.slice(1);
        continue;
      }

      const closing = this.pending.indexOf("]", name[0].length + 1);
      if (closing < 0) {
        if (!final) break;
        this.pending = "";
        break;
      }
      this.pending = this.pending.slice(closing + 1);
    }
    return normalizeLearnerText(final ? stripInternalTags(visible) : visible);
  }
}
