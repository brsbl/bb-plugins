// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stopMic } from "../services/mic";
import { windowReducer } from "../windows/state";
import { MediaPlayerWindow } from "./media-player";

vi.mock("../windows", () => ({ WindowFrame: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => {}));

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia } });
});
afterEach(() => {
  cleanup();
  stopMic();
  getUserMedia.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["play", () => screen.getByRole("button", { name: "Visualize the microphone" })],
  ["a click on the screen", () => screen.getByText("Click here to visualize your microphone.")],
])("asks for the microphone on %s, not on opening", (_name, target) => {
  const opened = windowReducer({ windows: [], nextZ: 1 }, { type: "open", spec: { kind: "media-player" }, rect: { x: 0, y: 0, width: 480, height: 380 } });
  render(<MediaPlayerWindow window={opened.windows[0]!} />);
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(target());
  expect(getUserMedia).toHaveBeenCalledOnce();
});
