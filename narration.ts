import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Claude 5 models' notes between tool calls arrive as thinking blocks: Anthropic replaces all but very short or
 * very long ones with a one- or two-sentence summary, written for the user. pi takes them for reasoning and hides
 * them behind "Thinking...". The block's signature says which it is: base64 protobuf whose readable header
 * holds the kind in field 8, "narration" for these notes and "thinking" for reasoning. Anthropic's docs call the signature
 * opaque and say not to parse it. If that header changes, the notes are drawn as thinking again, as in stock pi, and
 * watchLabels says so.
 */

export interface Block {
	type: string;
	text?: string;
	thinking?: string;
	thinkingSignature?: string;
	redacted?: boolean;
}

/** Field 8, then the length of the word. The header sits within the first 100 or so bytes; signatures can be many kilobytes. */
const NARRATION = "B\tnarration";
const REASONING = "B\bthinking";
const HEADER_CHARS = 400;

const labelled = (block: Block, label: string) => Buffer.from((block.thinkingSignature ?? "").slice(0, HEADER_CHARS), "base64").includes(label);

export const isNarration = (block: Block) => block.type === "thinking" && !!block.thinking?.trim() && labelled(block, NARRATION);

/** Every Claude model so far labels each signature one way or the other, so neither means the header changed. */
const unlabelled = (block: Block) =>
	block.type === "thinking" && !block.redacted && !!block.thinkingSignature && !labelled(block, NARRATION) && !labelled(block, REASONING);

/** Says once per session when Claude's notes can no longer be told from its reasoning, instead of quietly hiding them. */
export function watchLabels(pi: ExtensionAPI) {
	let told = false;
	pi.on("session_start", () => {
		told = false;
	});
	pi.on("message_end", ({ message }, ctx) => {
		if (told || message.role !== "assistant" || message.provider !== "anthropic" || !message.content.some(unlabelled)) return;
		told = true;
		ctx.ui.notify("pi-minimal-tools: Anthropic changed how it labels Claude's notes between tool calls, so they may be hidden again. The extension needs an update.", "error");
	});
}

/** The note as the agent's text, with Claude Code's dim mark: these are not Claude's exact words. */
export const asText = (block: Block): Block => ({ type: "text", text: `${block.thinking!.trim()} \x1b[2m·\u00a0summary\x1b[22m` });
