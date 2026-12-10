export type ChatShareNoteSelection = { id: string; revision: string };
export type ChatShareNoteSetting = { id: string; title: string; state: "not-shared" | "shared" | "changed" | "unavailable"; revision?: string };
