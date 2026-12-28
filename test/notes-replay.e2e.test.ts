import { expect, it } from "vitest";
import { replayDir } from "./helpers/pi";
import { replay, splitAtToolCalls } from "./helpers/replay";

it("Claude's notes between tool calls show as text in real pi; its reasoning stays hidden", { timeout: 300_000 }, async () => {
	const cwd = replayDir("notes", { hideThinkingBlock: true });
	const shown = async (withExtension: boolean, presses = 0) =>
		splitAtToolCalls(await replay("session-notes.jsonl", withExtension, cwd, { presses }), "Replay the notes proof.", "Notes replay finished.")
			.tools.map((line) => line.replaceAll("\u00a0", " ").trimEnd())
			.filter(Boolean);
	const note = " Found three files, so I am running the tests next. · summary";
	const group = "▸ Ran 1 command (ctrl+o to expand)";

	expect(await shown(true)).toEqual([group, note, group]);
	const [stock, level2] = [await shown(false), await shown(true, 1)];
	expect(level2).toContain(note);
	expect(level2.filter((line) => line === " Thinking...")).toHaveLength(2);
	expect(level2.join("\n")).not.toMatch(/private reasoning/i);
	expect(stock.join("\n")).not.toContain("Found three files");
});
