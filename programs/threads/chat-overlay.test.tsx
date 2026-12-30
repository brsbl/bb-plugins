// @vitest-environment jsdom
import { createContext, useContext, useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatOverlay, WindowChat } from "./chat-overlay";
const composer = createContext("overlay");
const renders: Record<string, number> = {};
vi.mock("@get-bb/plugin-sdk/app", () => ({ ThreadChat: ({ threadId }: { threadId: string }) => {
  renders[threadId] = (renders[threadId] ?? 0) + 1;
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

it("re-renders only the chat whose window changed", () => {
  const view = (variant: "compact" | "full") => <><ChatOverlay /><WindowChat threadId="c" variant={variant} /><WindowChat threadId="d" /></>;
  const result = render(view("compact"));
  const before = { c: renders.c, d: renders.d };
  result.rerender(view("full"));
  expect(renders.c).toBeGreaterThan(before.c!);
  expect(renders.d).toBe(before.d);
});
