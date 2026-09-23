import { stripInternalTags } from "./attempt-tracker.ts";

const STREAM_GUARD_LENGTH = 48;
const INTERNAL_METADATA_BOUNDARY =
  /(?:^|\r?\n)\[[A-Z][A-Z_]*:\s*/;

function normalizeLearnerText(value: string): string {
  return value.replace(/[\u2014\u2013]/g, " - ");
}

/**
 * Streams the learner-facing portion of a tagged tutor response while keeping
 * the private metadata block out of the UI. A short tail is retained so a tag
 * split across model chunks cannot leak to the learner.
 */
export class LearnerVisibleStream {
  private pending = "";
  private metadataStarted = false;

  push(delta: string): string {
    if (!delta || this.metadataStarted) return "";

    this.pending += delta;
    const boundary = this.pending.search(INTERNAL_METADATA_BOUNDARY);
    if (boundary >= 0) {
      const visible = this.pending.slice(0, boundary);
      this.pending = "";
      this.metadataStarted = true;
      return normalizeLearnerText(visible);
    }

    if (this.pending.length <= STREAM_GUARD_LENGTH) return "";
    const safeLength = this.pending.length - STREAM_GUARD_LENGTH;
    const visible = this.pending.slice(0, safeLength);
    this.pending = this.pending.slice(safeLength);
    return normalizeLearnerText(visible);
  }

  finish(): string {
    if (this.metadataStarted) return "";
    const visible = normalizeLearnerText(stripInternalTags(this.pending));
    this.pending = "";
    return visible;
  }
}
