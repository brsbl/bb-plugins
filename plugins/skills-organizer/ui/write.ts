import type { Composer } from "@get-bb/plugin";
import type { useService } from "@get-bb/plugin/app";

type Composing = ReturnType<typeof useService<typeof Composer>>;
type Prompt = NonNullable<NonNullable<Parameters<Composing["open"]>[0]>["initialPrompt"]>;
const WAIT_MS = 3_000;

/** Open a new message with this in it. What someone already wrote there stays, and this goes after it. */
export function write(composer: Composing, prompt: Prompt) {
  // bb puts this only in an empty message.
  composer.open({ focusPrompt: true, initialPrompt: prompt });
  const texts = [prompt].flat().filter((part) => typeof part === "string");
  const until = Date.now() + WAIT_MS;
  const add = () => {
    const message = composer.active();
    // The message takes a moment to open.
    if (message?.scope.kind !== "new-thread") return void (Date.now() < until && setTimeout(add, 50));
    if ((message.isEmpty && message.text === "") || texts.every((text) => message.text.includes(text.trim()))) return;
    message.insert(prompt, { at: "end", block: true });
    message.focus();
  };
  setTimeout(add, 50);
}
