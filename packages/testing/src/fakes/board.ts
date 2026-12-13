import type { BoardReader, CardSummary, FlowEvent, FlowEventKind } from "@patrolworks/orchestrator";

/** A deterministic in-memory BoardReader: the F1c tests run against this until the F1b real implementation. */
export class FakeBoardReader implements BoardReader {
  private readonly cards = new Map<string, CardSummary>();
  private readonly events: FlowEvent[] = [];
  private cursor = 0;

  constructor(cards: readonly CardSummary[] = []) {
    for (const card of cards) this.cards.set(card.id, card);
  }

  addCard(card: CardSummary): void {
    this.cards.set(card.id, card);
  }

  addEvent(cardId: string, kind: FlowEventKind, atMs: number): FlowEvent {
    this.cursor += 1;
    const event: FlowEvent = { cursor: this.cursor, cardId, kind, atMs };
    this.events.push(event);
    return event;
  }

  async board(): Promise<readonly CardSummary[]> {
    return [...this.cards.values()].sort((a, b) => {
      if (a.updatedAtMs !== b.updatedAtMs) return b.updatedAtMs - a.updatedAtMs;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }

  async show(id: string): Promise<CardSummary | null> {
    return this.cards.get(id) ?? null;
  }

  async eventsSince(cursor: number): Promise<readonly FlowEvent[]> {
    return this.events.filter((event) => event.cursor > cursor).sort((a, b) => a.cursor - b.cursor);
  }
}
