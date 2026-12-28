import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { plain } from "./claude-code";
import { EXTENSION, PI_TEST_BIN, copySession, replayDir } from "./pi";

const tmux = (...args: string[]) => execFileSync("tmux", args, { encoding: "utf8" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Resume a fixture in real, interactive pi with a clean user profile and
 * return the whole screen, colours included, once it has stopped changing and Ctrl+O was pressed `presses`
 * times. Stock pi starts collapsed and Ctrl+O expands; ours starts at level 1 (finished calls grouped),
 * then 2 (collapsed) and 3 (expanded). The window is tall enough for the whole session: in fullscreen
 * mode pi keeps no scrollback. With `click`, the mouse then clicks the first screen line that contains that text.
 */
export async function replay(fixture: string, withExtension: boolean, cwd = replayDir("replay"), { presses = 0, height = 300, click = "" } = {}): Promise<string[]> {
	const session = copySession(fixture, cwd);
	const name = `pct-replay-${process.pid}-${Date.now()}`;
	const profile = join(cwd, "profile");
	const final = JSON.parse(readFileSync(session, "utf8").trimEnd().split("\n").at(-1)!);
	const marker = final.message.content.findLast((block: { type: string }) => block.type === "text")?.text;
	if (final.message.role !== "assistant" || !marker) throw new Error(`missing final reply in ${fixture}`);
	tmux("new-session", "-d", "-s", name, "-x", "200", "-y", String(height), "-c", cwd,
		"env", `PI_CODING_AGENT_DIR=${profile}`, PI_TEST_BIN, "--no-context-files", "--no-skills",
		...(withExtension ? ["-e", EXTENSION] : []), "--session", session);
	try {
		let last = "";
		let stable = 0;
		for (let waited = 0; stable < 2; waited += 250) {
			if (waited > 60_000) throw new Error(`pi did not settle within 60 s replaying ${fixture}`);
			await sleep(250);
			const screen = tmux("capture-pane", "-e", "-p", "-S", "-3000", "-t", name);
			stable = screen === last && plain(screen.split("\n")).some((line) => line.trim() === marker) ? stable + 1 : 0;
			last = screen;
		}
		for (let i = 0; i < presses; i++) {
			tmux("send-keys", "-t", name, "C-o");
			await sleep(1000);
			last = tmux("capture-pane", "-e", "-p", "-S", "-3000", "-t", name);
		}
		if (click) {
			const row = tmux("capture-pane", "-p", "-t", name).split("\n").findIndex((l) => l.includes(click)) + 1;
			if (row === 0) throw new Error(`nothing to click: "${click}" is not on screen`);
			// An SGR mouse press and release at column 10 of that line; a terminal sends them as two writes.
			tmux("send-keys", "-t", name, "-l", `\x1b[<0;10;${row}M`);
			tmux("send-keys", "-t", name, "-l", `\x1b[<0;10;${row}m`);
			await sleep(1000);
			last = tmux("capture-pane", "-e", "-p", "-S", "-3000", "-t", name);
		}
		return last.split("\n");
	} finally {
		tmux("kill-session", "-t", name);
	}
}



/**
 * Split a replayed single-turn session into what comes before the tool calls (header, prompt), the
 * tool calls themselves, and what comes after (reply, footer). The anchors are the last words of the
 * prompt and the first words of the reply.
 */
export function splitAtToolCalls(screen: string[], promptEnd: string, replyStart: string) {
	const lines = plain(screen);
	const from = lines.findIndex((l) => l.includes(promptEnd));
	const to = lines.findIndex((l, i) => i > from && l.trimStart().startsWith(replyStart));
	if (from === -1 || to === -1) throw new Error(`anchors not found: "${promptEnd}" … "${replyStart}"`);
	return { before: lines.slice(0, from + 1), tools: lines.slice(from + 1, to), after: lines.slice(to) };
}

/** Non-empty lines without separators and "Thinking...". */
export const countedLines = (lines: string[]) =>
	lines.filter((l) => l.trim() !== "" && !/^[─━\s]+$|Thinking\.\.\./.test(l));
