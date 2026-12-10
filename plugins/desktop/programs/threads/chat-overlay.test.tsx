// @vitest-environment jsdom
import { createContext, useContext, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatOverlay, WindowChat } from "./chat-overlay";
const composer = createContext("overlay");
vi.mock("@get-bb/plugin-sdk/app", () => ({ ThreadChat: ({ threadId }: { threadId: string }) => {
  const scope = useContext(composer);
  const [draft, setDraft] = useState("");
  return <input aria-label={threadId} data-scope={scope} value={draft} onChange={(event) => setDraft(event.target.value)} />;
} }));
afterEach(cleanup);
it("isolates chats from the home composer and keeps their drafts through updates", () => {
  const view = (variant: "compact" | "full", second = true) => <><ChatOverlay /><composer.Provider value="home"><WindowChat threadId="a" variant={variant} />{second && <WindowChat threadId="b" />}</composer.Provider></>;
  const result = render(view("compact"));
  expect(screen.getByLabelText("a").getAttribute("data-scope")).toBe("overlay");
  fireEvent.change(screen.getByLabelText("a"), { target: { value: "First draft" } });
  fireEvent.change(screen.getByLabelText("b"), { target: { value: "Second draft" } });
  result.rerender(view("full"));
  expect((screen.getByLabelText("a") as HTMLInputElement).value).toBe("First draft");
  expect((screen.getByLabelText("b") as HTMLInputElement).value).toBe("Second draft");
  result.rerender(view("full", false));
  expect(screen.queryByLabelText("b")).toBeNull();
});
