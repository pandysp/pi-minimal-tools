/**
 * Claude 5 models' notes between tool calls arrive as thinking blocks: Anthropic replaces all but very short or
 * very long ones with a one- or two-sentence summary, written for the user. pi takes them for reasoning and hides
 * them behind "Thinking...". The block's signature says which it is: base64 protobuf whose readable header
 * holds the kind in field 8, "narration" for these notes and "thinking" for reasoning. Anthropic's docs call the signature
 * opaque and say not to parse it: if that header changes, the notes are drawn as thinking again, as in stock pi.
 */

export interface Block {
	type: string;
	text?: string;
	thinking?: string;
	thinkingSignature?: string;
}

/** Field 8, 9 characters long. The header sits within the first 100 or so bytes; signatures can be many kilobytes. */
const NARRATION = "B\tnarration";
const HEADER_CHARS = 400;

export const isNarration = (block: Block) =>
	block.type === "thinking" && !!block.thinking?.trim() && Buffer.from((block.thinkingSignature ?? "").slice(0, HEADER_CHARS), "base64").includes(NARRATION);

/** The note as the agent's text, with Claude Code's dim mark: these are not Claude's exact words. */
export const asText = (block: Block): Block => ({ type: "text", text: `${block.thinking!.trim()} \x1b[2m·\u00a0summary\x1b[22m` });
