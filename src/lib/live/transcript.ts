/**
 * Transcript of a conversation-mode session: alternating turns of the learner
 * ("user") and the AI partner ("model"). Live transcription arrives in small
 * fragments; the builder folds fragments of the same speaker into one turn.
 */

export interface TranscriptTurn {
  role: "user" | "model";
  text: string;
}

export class TranscriptBuilder {
  private turns: TranscriptTurn[] = [];

  addUserText(fragment: string): void {
    this.add("user", fragment);
  }

  addModelText(fragment: string): void {
    this.add("model", fragment);
  }

  private add(role: TranscriptTurn["role"], fragment: string): void {
    if (!fragment) return;
    const last = this.turns[this.turns.length - 1];
    if (last && last.role === role) last.text += fragment;
    else this.turns.push({ role, text: fragment });
  }

  /** The turns so far (copies; safe to hand to React state). */
  list(): TranscriptTurn[] {
    return this.turns.map((t) => ({ role: t.role, text: t.text.trim() })).filter((t) => t.text);
  }
}
