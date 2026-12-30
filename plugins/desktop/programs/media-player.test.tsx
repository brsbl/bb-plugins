// @vitest-environment jsdom
import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { stopMic } from "../services/mic";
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("asks for the microphone on play, not on opening", () => {
  render(
    <MediaPlayerWindow
      window={{ id: "media-player", spec: { kind: "media-player" }, rect: { x: 0, y: 0, width: 480, height: 380 }, z: 1, minimized: false, restoreRect: null }}
    />,
  );
  expect(getUserMedia).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Visualize the microphone" }));
  expect(getUserMedia).toHaveBeenCalledOnce();
});
