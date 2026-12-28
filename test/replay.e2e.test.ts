import { describe, expect, it } from "vitest";
import { basename } from "node:path";
import { REPO, replayDir } from "./helpers/pi";
import { countedLines, replay, splitAtToolCalls } from "./helpers/replay";

// Real pi in tmux, waiting for the screen to settle: allow minutes, not vitest's default 5 seconds.
describe("replayed sessions in real pi with an isolated profile", { timeout: 300_000 }, () => {
	it("three bash calls and a read take fewer lines than stock and at most 11 lines", async () => {
		const cwd = replayDir("test-c");
		const count = async (withExtension: boolean) => {
			const { tools } = splitAtToolCalls(await replay("session-bash-read.jsonl", withExtension, cwd, { presses: withExtension ? 1 : 0 }), "Then summarise in 2 sentences", "The sample contains");
			return countedLines(tools);
		};
		const [stock, ours] = [await count(false), await count(true)];
		console.log(`test C: stock ${stock.length} lines, ours ${ours.length} lines\n${ours.join("\n")}`);
		for (const row of ["$ ls -1 | head -3", "$ uname -s", "Searched for 1 pattern", "read notes.md"]) expect(ours.join("\n")).toContain(row);
		expect(stock.length).toBeGreaterThan(11);
		expect(ours.length).toBeLessThanOrEqual(11);
	});

	it("header, prompt, reply and footer are unchanged, apart from our extension's name", async () => {
		// Same folder for both: it is shown in the footer.
		const cwd = replayDir("r72");
		// No Ctrl+O on either side: the text around the tool rows does not depend on the level.
		const parts = async (withExtension: boolean) =>
			splitAtToolCalls(await replay("session-mixed.jsonl", withExtension, cwd), "with one short sentence.", "I ran all nine");
		const [stock, ours] = [await parts(false), await parts(true)];
		// Remove only the startup listing and its own spacer. Keep the prompt spacing.
		const start = ours.before.indexOf("[Extensions]");
		expect(start).toBeGreaterThan(0);
		expect(ours.before.slice(start - 1, start + 2)).toEqual(["", "[Extensions]", `  ${basename(REPO)}`]);
		ours.before.splice(start - 1, 3);
		expect(ours.before).toEqual(stock.before);

		// Shorter tool rows leave more empty screen above the fixed bottom editor.
		// Compare the reply and editor/footer separately, retaining their internal blank lines.
		const splitAtEditor = (lines: string[]) => {
			let bottom = lines.length - 1;
			while (bottom >= 0 && !/^─+$/.test(lines[bottom])) bottom--;
			const top = bottom - 2;
			expect(top, "empty editor between two rules").toBeGreaterThan(0);
			expect(lines[top]).toBe(lines[bottom]);
			expect(lines[top + 1]).toBe("");
			let end = top;
			while (end > 0 && lines[end - 1] === "") end--;
			return [lines.slice(0, end), lines.slice(top)];
		};
		expect(splitAtEditor(ours.after)).toEqual(splitAtEditor(stock.after));
	});
});
