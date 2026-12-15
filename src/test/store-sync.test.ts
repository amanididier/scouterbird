import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, getState } from "@/lib/store";

describe("desktop WebView workspace synchronization", () => {
  it("applies workspace changes written by the sibling Tauri WebView", () => {
    // Ensure the store has installed its cross-window storage listener.
    getState();

    const incoming = {
      settings: { ...DEFAULT_SETTINGS, provider: "demo" },
      conversations: [{
        id: "shared-conversation",
        title: "Shared from the main window",
        messages: [{ id: "message-1", role: "user", content: "Keep this in sync." }],
        updatedAt: 123456
      }],
      notes: [{
        id: "shared-note",
        title: "Shared note",
        content: "Workspace changes arrive in the other WebView.",
        project: "Desktop",
        attachments: [],
        updatedAt: 123456,
        pinned: false
      }],
      activeNoteId: "shared-note",
      activeId: "shared-conversation"
    };

    window.dispatchEvent(new StorageEvent("storage", {
      key: "scouterbird:v2",
      newValue: JSON.stringify(incoming)
    }));

    const state = getState();
    expect(state.settings.provider).toBe("demo");
    expect(state.activeId).toBe("shared-conversation");
    expect(state.conversations[0]?.messages[0]?.content).toBe("Keep this in sync.");
    expect(state.notes[0]?.content).toContain("other WebView");
    expect(state.activeNoteId).toBe("shared-note");
  });
});
