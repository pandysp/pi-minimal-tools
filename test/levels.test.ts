import { AssistantMessageComponent, createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition, type ExtensionAPI, SessionManager, type ToolRenderers } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { claudeBash } from "../bash-row";
import { shortCodemode } from "../codemode-row";
import { withDot } from "../dotted-row";
import { foldable } from "../groups";
import { hideable, watchLevels } from "../levels";
import { hideThinking } from "../thinking";
import { shortWrite } from "../write-row";
import { stockCodemode } from "./helpers/codemode";
import { GREY, plain } from "./helpers/claude-code";
import { liveRow } from "./helpers/row";
import { NARRATION_SIGNATURE, REASONING_SIGNATURE } from "./helpers/signatures";

/** pi's real in-memory session, filled the way pi saves a conversation. */
function chat() {
	const sm = SessionManager.inMemory("/tmp");
	const meta = { api: "anthropic-messages", provider: "anthropic", model: "test", usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: 0 };
	const save = (message: unknown) => sm.appendMessage(message as never);
	return {
		sm,
		user: (text: string) => save({ role: "user", content: text, timestamp: 0 }),
		/** One assistant message: optional thinking and text, then tool calls ([id, tool, args]). */
		assistant: (calls: [string, string, Record<string, unknown>][], { text = "", thinking = "", thinkingSignature = "" } = {}) =>
			save({
				role: "assistant",
				content: [
					...(thinking ? [{ type: "thinking", thinking, thinkingSignature }] : []),
					...(text ? [{ type: "text", text }] : []),
					...calls.map(([id, name, args]) => ({ type: "toolCall", id, name, arguments: args })),
				],
				stopReason: calls.length ? "toolUse" : "stop",
				...meta,
			}),
		result: (id: string, name: string, text: string, { isError = false, details = undefined as unknown } = {}) =>
			save({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError, details, timestamp: 0 }),
	};
}

/** An interactive session as pi drives it: our input listener sees each key first, then pi handles it. */
function session({ expanded = false, sm = chat().sm, rows = [] as { expand: (on: boolean) => void }[] } = {}) {
	let start: ((event: unknown, ctx: unknown) => void) | undefined;
	let listener: ((data: string) => unknown) | undefined;
	let flag = expanded;
	const ui = {
		getToolsExpanded: () => flag,
		// Like pi, a change of the flag redraws every row with it.
		setToolsExpanded: vi.fn((value: boolean) => { flag = value; for (const r of rows) r.expand(value); }),
		onTerminalInput: vi.fn((handler: (data: string) => unknown) => { listener = handler; return () => {}; }),
	};
	watchLevels({ on: (_event: string, handler: typeof start) => { start = handler; } } as unknown as ExtensionAPI);
	start!({ type: "session_start" }, { mode: "tui", ui, sessionManager: sm });
	const afterKey = async (flips: boolean) => {
		listener!(flips ? "\x0f" : "a");
		if (flips) {
			flag = !flag;
			for (const r of rows) r.expand(flag);
		}
		await new Promise((resolve) => process.nextTick(resolve));
	};
	return { ui, ctrlO: () => afterKey(true), otherKey: () => afterKey(false), expanded: () => flag };
}

const custom: ToolRenderers & { name: string } = {
	name: "custom",
	renderCall: (args) => new Text(`custom ${JSON.stringify(args)}`, 0, 0),
	renderResult: (result) => new Text((result.content[0] as { text: string }).text, 0, 0),
};
const definitions: Record<string, ToolRenderers & { name: string }> = {
	custom,
	bash: { name: "bash", ...claudeBash(createBashToolDefinition("/tmp")) },
	read: { name: "read", ...createReadToolDefinition("/tmp") },
	write: { name: "write", ...shortWrite(createWriteToolDefinition("/tmp")) },
	edit: { name: "edit", ...withDot("edit", createEditToolDefinition("/tmp")) },
	codemode: { name: "codemode", ...shortCodemode(stockCodemode()) },
};
for (const name of Object.keys(definitions)) foldable.add(name);

const wrapped = (definition: ToolRenderers & { name: string }) => ({ name: definition.name, ...hideable(definition) });

/** A row as pi draws it, given its saved outcome (or none: still running). Plain text, blank lines dropped. */
function row(id: string, tool: string, args: Record<string, unknown>, result?: { text: string; isError?: boolean; details?: unknown }, expanded = false) {
	const r = liveRow(wrapped(definitions[tool]), args, { id });
	if (result) r.output(result.text, { isError: result.isError, details: result.details });
	r.expand(expanded);
	return plain(r.render(160)).filter((l) => l.trim());
}

/** A conversation with one group: bash ok, bash failed, read, write, edit, custom. */
function oneGroup() {
	const c = chat();
	c.user("go");
	const calls: [string, string, Record<string, unknown>, { text: string; isError?: boolean }][] = [
		["b1", "bash", { command: "ls" }, { text: "a.txt" }],
		["b2", "bash", { command: "cat missing.txt" }, { text: "cat: missing.txt: No such file or directory\n\nCommand exited with code 1", isError: true }],
		["r1", "read", { path: "a.txt" }, { text: "alpha" }],
		["w1", "write", { path: "b.txt", content: "x" }, { text: "Successfully wrote 1 bytes to b.txt" }],
		["e1", "edit", { path: "b.txt", edits: [{ oldText: "x", newText: "y" }] }, { text: "Successfully replaced 1 block(s) in b.txt." }],
		["x1", "custom", { a: 1 }, { text: "done" }],
	];
	for (const [id, tool, args, result] of calls) {
		c.assistant([[id, tool, args]]);
		c.result(id, tool, result.text, { isError: result.isError });
	}
	c.assistant([], { text: "Done." });
	return { c, calls };
}

describe("Ctrl+O cycles 1 → 2 → 3 → 1 on pi's own expanded flag", () => {
	it("a new interactive session starts at level 1; each flip is one step; 1 → 2 keeps pi collapsed", async () => {
		const c = chat();
		c.assistant([["x1", "custom", {}]]);
		c.result("x1", "custom", "done");
		c.assistant([], { text: "Done." });
		const pi = session({ sm: c.sm });
		const draw = () => row("x1", "custom", {}, { text: "done" }, pi.expanded()).join("\n");
		expect(draw()).toBe("▸ 1 action (ctrl+o to expand)");
		await pi.ctrlO();
		expect(pi.ui.setToolsExpanded).toHaveBeenCalledWith(false);
		expect(pi.expanded()).toBe(false);
		expect(draw()).toContain("done");
		await pi.ctrlO();
		expect(pi.expanded()).toBe(true);
		await pi.ctrlO();
		expect(pi.expanded()).toBe(false);
		expect(draw()).toBe("▸ 1 action (ctrl+o to expand)");
		expect(pi.ui.setToolsExpanded).toHaveBeenCalledTimes(1);
	});

	it("keys that leave pi's flag alone do not move the cycle", async () => {
		const c = chat();
		c.assistant([["x1", "custom", {}]]);
		c.result("x1", "custom", "done");
		c.assistant([], { text: "Done." });
		const pi = session({ sm: c.sm });
		await pi.otherKey();
		await pi.otherKey();
		expect(row("x1", "custom", {}, { text: "done" })).toEqual(["▸ 1 action (ctrl+o to expand)"]);
		expect(pi.ui.setToolsExpanded).not.toHaveBeenCalled();
	});

	it("a session that starts expanded is at level 3, and its next step is level 1", async () => {
		const c = chat();
		c.assistant([["x1", "custom", {}]]);
		c.result("x1", "custom", "done");
		c.assistant([], { text: "Done." });
		const pi = session({ expanded: true, sm: c.sm });
		await pi.ctrlO();
		expect(row("x1", "custom", {}, { text: "done" })).toEqual(["▸ 1 action (ctrl+o to expand)"]);
	});

	it.each(["print", "rpc", "json"])("%s mode: no input listener and nothing folded", async (mode) => {
		// A fresh copy of the module: the other tests here leave theirs at level 1.
		vi.resetModules();
		const fresh = await import("../levels");
		const c = chat();
		c.assistant([["x1", "custom", {}]]);
		c.result("x1", "custom", "done");
		c.assistant([], { text: "Done." });
		const onTerminalInput = vi.fn();
		let start: ((event: unknown, ctx: unknown) => void) | undefined;
		fresh.watchLevels({ on: (_event: string, handler: typeof start) => { start = handler; } } as unknown as ExtensionAPI);
		start!({ type: "session_start" }, { mode, ui: { onTerminalInput, getToolsExpanded: () => false }, sessionManager: c.sm });
		expect(onTerminalInput).not.toHaveBeenCalled();
		const r = liveRow({ name: "custom", ...fresh.hideable(custom) }, {}, { id: "x1" });
		r.output("done");
		expect(plain(r.render()).join("\n")).toContain("done");
	});
});

describe("level 1: one summary line per turn", () => {
	it("the last finished call draws the summary in a fixed order with failures per kind; the others draw nothing", () => {
		const { c, calls } = oneGroup();
		session({ sm: c.sm });
		const drawn = calls.map(([id, tool, args, result]) => row(id, tool, args, result));
		expect(drawn.at(-1)).toEqual(["▸ Ran 2 commands (1 failed), created 1 file, read 1 file, edited 1 file, and 1 more action (ctrl+o to expand)"]);
		for (const lines of drawn.slice(0, -1)) expect(lines).toEqual([]);
	});

	it("the summary marker is grey, also when a call failed; only the failed count is red", () => {
		const { c, calls } = oneGroup();
		session({ sm: c.sm });
		const [id, tool, args, result] = calls.at(-1)!;
		const r = liveRow(wrapped(definitions[tool]), args, { id });
		r.output(result.text);
		const line = r.render(160).join("");
		expect(line).toContain(`${GREY}▸`);
		// The last colour code before a piece of text is the colour it is drawn in.
		const colourBefore = (text: string) => line.slice(0, line.indexOf(text)).match(/\x1b\[38;[\d;]+m/g)?.at(-1);
		expect(colourBefore("Ran 2 commands")).toBeDefined();
		expect(colourBefore(" (1 failed)")).toBeDefined();
		expect(colourBefore(" (1 failed)")).not.toBe(colourBefore("Ran 2 commands"));
	});

	it("your messages end a group; the agent's text, notes and thinking do not", () => {
		const c = chat();
		c.user("go");
		c.assistant([["b1", "bash", { command: "ls" }]]);
		c.result("b1", "bash", "a.txt");
		c.assistant([["b2", "bash", { command: "pwd" }]], { thinking: "next: where am I" });
		c.result("b2", "bash", "/tmp");
		c.assistant([["b3", "bash", { command: "date" }]], { text: "Now the date." });
		c.result("b3", "bash", "today");
		c.assistant([["b4", "bash", { command: "id" }]], { thinking: "Found the date.", thinkingSignature: NARRATION_SIGNATURE });
		c.result("b4", "bash", "me");
		c.assistant([], { text: "Done." });
		c.user("again");
		c.assistant([["b5", "bash", { command: "whoami" }]]);
		c.result("b5", "bash", "me");
		c.assistant([], { text: "Done." });
		session({ sm: c.sm });
		for (const [id, command] of [["b1", "ls"], ["b2", "pwd"], ["b3", "date"]]) expect(row(id, "bash", { command }, { text: "x" })).toEqual([]);
		expect(row("b4", "bash", { command: "id" }, { text: "me" })).toEqual(["▸ Ran 4 commands (ctrl+o to expand)"]);
		expect(row("b5", "bash", { command: "whoami" }, { text: "me" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
	});

	it("an extension message ends a group only when pi shows it", () => {
		const c = chat();
		c.assistant([["b1", "bash", { command: "ls" }]]);
		c.result("b1", "bash", "a.txt");
		c.sm.appendCustomMessageEntry("note", "hidden context", false);
		c.assistant([["b2", "bash", { command: "pwd" }]]);
		c.result("b2", "bash", "/tmp");
		c.sm.appendCustomMessageEntry("note", "shown note", true);
		c.assistant([["b3", "bash", { command: "date" }]]);
		c.result("b3", "bash", "today");
		c.assistant([], { text: "Done." });
		session({ sm: c.sm });
		expect(row("b1", "bash", { command: "ls" }, { text: "a.txt" })).toEqual([]);
		expect(row("b2", "bash", { command: "pwd" }, { text: "/tmp" })).toEqual(["▸ Ran 2 commands (ctrl+o to expand)"]);
		expect(row("b3", "bash", { command: "date" }, { text: "today" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
	});

	it("a tool without drawing code of its own ends the group and is not counted", () => {
		const c = chat();
		c.assistant([["b1", "bash", { command: "ls" }]]);
		c.result("b1", "bash", "a.txt");
		c.assistant([["p1", "plain_tool", {}]]);
		c.result("p1", "plain_tool", "plain");
		c.assistant([["b2", "bash", { command: "pwd" }]]);
		c.result("b2", "bash", "/tmp");
		c.assistant([], { text: "Done." });
		session({ sm: c.sm });
		expect(row("b1", "bash", { command: "ls" }, { text: "a.txt" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
		expect(row("b2", "bash", { command: "pwd" }, { text: "/tmp" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
	});

	it("a running call draws its normal row and is not counted yet; a call not saved yet draws its normal row", () => {
		const c = chat();
		c.assistant([["b1", "bash", { command: "ls" }]]);
		c.result("b1", "bash", "a.txt");
		c.assistant([["b2", "bash", { command: "sleep 8" }]]);
		session({ sm: c.sm });
		expect(row("b1", "bash", { command: "ls" }, { text: "a.txt" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
		expect(row("b2", "bash", { command: "sleep 8" }).join("\n")).toContain("$ sleep 8");
		expect(row("unsaved", "bash", { command: "echo hi" }).join("\n")).toContain("$ echo hi");
	});

	it("the latest finished call stays its own row until something later is saved, then folds", () => {
		const c = chat();
		c.assistant([["b1", "bash", { command: "echo one" }]]);
		c.result("b1", "bash", "one");
		session({ sm: c.sm });
		expect(row("b1", "bash", { command: "echo one" }, { text: "one" }).join("\n")).toContain("$ echo one");
		c.assistant([["b2", "bash", { command: "pwd" }]]);
		expect(row("b1", "bash", { command: "echo one" }, { text: "one" })).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
		expect(row("b2", "bash", { command: "pwd" }).join("\n")).toContain("$ pwd");
	});

	it("a click on the summary opens the group: every row shows above the summary; a second click closes it", () => {
		const { c, calls } = oneGroup();
		session({ sm: c.sm });
		const rows = calls.map(([id, tool, args, result]) => {
			const r = liveRow(wrapped(definitions[tool]), args, { id });
			r.output(result.text, { isError: result.isError });
			return r;
		});
		const screen = () => plain(rows.flatMap((r) => r.render(160))).filter((l) => l.trim());
		expect(screen()).toEqual(["▸ Ran 2 commands (1 failed), created 1 file, read 1 file, edited 1 file, and 1 more action (ctrl+o to expand)"]);
		// pi's own click handling: a click on a row toggles that row's expanded flag.
		rows.at(-1)!.expand(true);
		const open = screen();
		expect(open.at(-1)).toBe("▾ Ran 2 commands (1 failed), created 1 file, read 1 file, edited 1 file, and 1 more action (ctrl+o to expand)");
		// The rows sit 2 columns to the right of the summary line.
		expect(open.slice(0, -1).filter((line) => !line.startsWith("  "))).toEqual([]);
		for (const text of ["Listed 1 directory", "$ cat missing.txt", "read a.txt", "write b.txt", "edit b.txt", "custom"]) expect(open.join("\n")).toContain(text);
		// The summary's own row draws collapsed, like the others.
		expect(open.join("\n")).not.toContain("Took");
		rows.at(-1)!.expand(false);
		expect(screen()).toEqual(["▸ Ran 2 commands (1 failed), created 1 file, read 1 file, edited 1 file, and 1 more action (ctrl+o to expand)"]);
	});

	it("while the agent works, the summary moves to the latest folded call; an opened group stays open and one click closes it", () => {
		const c = chat();
		const rows: ReturnType<typeof liveRow>[] = [];
		const run = (id: string, command: string) => {
			c.assistant([[id, "bash", { command }]]);
			const r = liveRow(wrapped(definitions.bash), { command }, { id });
			r.output(`out ${id}`);
			c.result(id, "bash", `out ${id}`);
			rows.push(r);
		};
		const screen = () => plain(rows.flatMap((r) => r.render(160))).filter((l) => l.trim());
		run("b1", "echo one");
		run("b2", "echo two");
		session({ sm: c.sm });
		expect(screen()[0]).toBe("▸ Ran 1 command (ctrl+o to expand)");
		rows[0].expand(true);
		expect(screen()[2]).toBe("▾ Ran 1 command (ctrl+o to expand)");
		run("b3", "echo three");
		const open = screen();
		expect(open.filter((l) => l.includes("Ran "))).toEqual(["▾ Ran 2 commands (ctrl+o to expand)"]);
		expect(open.indexOf("▾ Ran 2 commands (ctrl+o to expand)")).toBeGreaterThan(open.findIndex((l) => l.includes("$ echo two")));
		// The first row took that click for the summary: pi redraws it with its flag still on, and it stays collapsed.
		rows[0].expand(true);
		expect(screen().join("\n")).not.toContain("Took");
		rows[1].expand(true);
		expect(screen()[0]).toBe("▸ Ran 2 commands (ctrl+o to expand)");
	});

	it("a click on the latest row before it folds does not swallow the first click on its summary", () => {
		const c = chat();
		c.assistant([["b1", "bash", { command: "echo one" }]]);
		c.result("b1", "bash", "one");
		session({ sm: c.sm });
		const r = liveRow(wrapped(definitions.bash), { command: "echo one" }, { id: "b1" });
		r.output("one");
		r.expand(true); // a click while it is still the latest call
		c.assistant([["b2", "bash", { command: "pwd" }]]);
		expect(plain(r.render(160)).filter((l) => l.trim())).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
		r.expand(false); // the first click on the summary
		expect(plain(r.render(160)).join("\n")).toContain("$ echo one");
	});

	it("Ctrl+O back to level 1 closes an opened group", async () => {
		const { c, calls } = oneGroup();
		const rows = calls.map(([id, tool, args, result]) => {
			const r = liveRow(wrapped(definitions[tool]), args, { id });
			r.output(result.text, { isError: result.isError });
			return r;
		});
		const pi = session({ sm: c.sm, rows });
		const screen = () => plain(rows.flatMap((r) => r.render(160))).filter((l) => l.trim());
		rows.at(-1)!.expand(true);
		expect(screen().length).toBeGreaterThan(1);
		await pi.ctrlO();
		await pi.ctrlO();
		await pi.ctrlO();
		expect(pi.expanded()).toBe(false);
		expect(screen()).toEqual(["▸ Ran 2 commands (1 failed), created 1 file, read 1 file, edited 1 file, and 1 more action (ctrl+o to expand)"]);
	});

	it("in an opened group, a click on another row expands that row as pi does", () => {
		const { c, calls } = oneGroup();
		session({ sm: c.sm });
		const rows = calls.map(([id, tool, args, result]) => {
			const r = liveRow(wrapped(definitions[tool]), args, { id });
			r.output(result.text, { isError: result.isError });
			return r;
		});
		rows.at(-1)!.expand(true);
		const before = plain(rows[2].render(160)).join("\n");
		rows[2].expand(true);
		expect(plain(rows[2].render(160)).join("\n")).not.toBe(before);
		expect(plain(rows[2].render(160)).join("\n")).toContain("alpha");
	});

	it("failure rules follow the rows: a grep that found nothing succeeded; a codemode script with a failed call inside failed", () => {
		const c = chat();
		c.assistant([["g1", "bash", { command: "grep zzz notes.txt" }]]);
		c.result("g1", "bash", "(no output)\n\nCommand exited with code 1", { isError: true });
		c.assistant([["m1", "codemode", { code: "return 1;" }]]);
		c.result("m1", "codemode", "Script completed\nWall time 0.1 seconds\nOutput:\n1", { details: { calls: [{ name: "read", args: "{}", status: "error", durationMs: 1 }] } });
		c.assistant([], { text: "Done." });
		session({ sm: c.sm });
		expect(row("m1", "codemode", { code: "return 1;" }, { text: "Script completed" })).toEqual([
			"▸ Ran 1 command, and 1 more action (1 failed) (ctrl+o to expand)",
		]);
	});
});

describe("levels 2 and 3 draw exactly what pi draws without us", () => {
	const read = { name: "read", ...createReadToolDefinition("/tmp") };
	const edit = { name: "edit", ...createEditToolDefinition("/tmp") };
	const states: [string, (row: ReturnType<typeof liveRow>) => void][] = [
		["running", () => {}],
		["streaming", (row) => row.output("partial 1\npartial 2", { partial: true })],
		["succeeded", (row) => row.output(Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n"))],
		["failed", (row) => row.output("ENOENT: no such file", { isError: true })],
	];
	const cases: [string, ToolRenderers & { name: string }, Record<string, unknown>][] = [
		["read (pi's default shell, our copy of its frame)", read, { path: "notes.md" }],
		["custom tool with its own drawing (default shell)", custom, { a: 1 }],
		["edit (pi's self shell)", edit, { path: "a.txt", edits: [{ oldText: "a", newText: "b" }] }],
	];
	for (const [label, definition, args] of cases) {
		for (const [state, drive] of states) {
			for (const expanded of [false, true]) {
				it(`${label}, ${state}, level ${expanded ? 3 : 2}: identical, colours included`, async () => {
					const pi = session();
					await pi.ctrlO();
					if (expanded) await pi.ctrlO();
					const draw = (d: ToolRenderers & { name: string }) => {
						const row = liveRow(d, args);
						drive(row);
						row.expand(pi.expanded());
						return row.render(120);
					};
					expect(draw(wrapped(definition))).toEqual(draw(definition));
				});
			}
		}
	}
});

/** A finished row drawn as pi would. */
function finished(definition: ToolRenderers & { name: string }, args: Record<string, unknown>, result: { text: string; isError?: boolean; details?: unknown }, id?: string) {
	const r = liveRow(definition, args, { id });
	r.output(result.text, { isError: result.isError, details: result.details });
	return r.render();
}

describe("third-party renderers that throw: pi's generic fallback, nothing lost or stale", () => {
	it("a call renderer that throws still shows the result", async () => {
		const pi = session();
		await pi.ctrlO();
		const broken = { ...custom, renderCall: () => { throw new Error("broken call renderer"); } };
		expect(plain(finished(wrapped(broken), { a: 1 }, { text: "final output" })).join("\n")).toContain("final output");
	});

	it("a result renderer that throws on the final result never shows the earlier partial result", async () => {
		const pi = session();
		await pi.ctrlO();
		const broken = {
			...custom,
			renderResult: (result: { content: { text?: string }[] }, options: { isPartial: boolean }) => {
				if (!options.isPartial) throw new Error("broken result renderer");
				return new Text(result.content[0].text ?? "", 0, 0);
			},
		} as ToolRenderers & { name: string };
		const row = liveRow(wrapped(broken), { a: 1 });
		row.output("partial output", { partial: true });
		row.output("final text");
		const text = plain(row.render()).join("\n");
		expect(text).not.toContain("partial output");
		expect(text).toContain("final text");
	});

	it.each(["renderCall", "renderResult"] as const)("level 1 keeps its summary line, once, when %s throws on the row that draws it", (broken) => {
		const c = chat();
		c.assistant([["x1", "custom", {}]]);
		c.result("x1", "custom", "done");
		c.assistant([], { text: "Done." });
		session({ sm: c.sm });
		const lines = finished(wrapped({ ...custom, [broken]: () => { throw new Error("broken renderer"); } }), {}, { text: "done" }, "x1");
		expect(plain(lines).filter((line) => line.includes("1 action"))).toEqual(["▸ 1 action (ctrl+o to expand)"]);
	});
});

describe("the call the model is writing", () => {
	it("folds the older call in the frame the new call appears, before the new one is saved", () => {
		const c = chat();
		c.assistant([["w1", "bash", { command: "echo one" }]]);
		c.result("w1", "bash", "one");
		const pi = { on: vi.fn() };
		watchLevels(pi as unknown as ExtensionAPI);
		const handler = (name: string) => pi.on.mock.calls.find(([event]) => event === name)![1] as (event: unknown) => void;
		session({ sm: c.sm });
		const older = () => row("w1", "bash", { command: "echo one" }, { text: "one" });
		expect(older().join("\n")).toContain("$ echo one");
		// The model starts thinking: the older call stays.
		handler("message_update")({ message: { role: "assistant", content: [{ type: "thinking", thinking: "next" }] } });
		expect(older().join("\n")).toContain("$ echo one");
		// The next call starts to stream: pi draws it now and saves it later.
		handler("message_update")({ message: { role: "assistant", content: [{ type: "toolCall", id: "w2", name: "bash", arguments: {} }] } });
		expect(older()).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
		// Saved: the call stays folded.
		handler("message_end")({ message: {} });
		c.assistant([["w2", "bash", { command: "pwd" }]]);
		expect(older()).toEqual(["▸ Ran 1 command (ctrl+o to expand)"]);
	});
});

describe("level 1 hides Thinking... once the message goes on", () => {
	hideThinking({ on: vi.fn() } as unknown as ExtensionAPI);
	const thinking = { type: "thinking", thinking: "Let me look around." };
	const text = { type: "text", text: "Here is the answer." };
	const call = { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } };
	const message = (...content: object[]) => ({ role: "assistant", content, stopReason: "stop", timestamp: 0 }) as never;
	/** pi's real message row, with thinking shown as its label as in the user's settings. */
	const draw = (row: AssistantMessageComponent) => plain(row.render(80));
	const rowOf = (...content: object[]) => new AssistantMessageComponent(message(...content), true);

	it("hides the label and its spacing when text or a tool call follows; keeps the thinking still in progress", () => {
		session();
		expect(draw(rowOf(thinking, text))).toEqual(["", " Here is the answer."]);
		expect(draw(rowOf(thinking, call))).toEqual([]);
		expect(draw(rowOf(thinking))).toEqual(["", " Thinking..."]);
	});

	it("the streaming label disappears in the frame the tool call arrives", () => {
		session();
		const row = rowOf(thinking);
		expect(draw(row)).toEqual(["", " Thinking..."]);
		row.updateContent(message(thinking, call), true);
		expect(draw(row)).toEqual([]);
	});

	it("levels 2 and 3 draw pi's row unchanged; back at level 1 it hides again; the row keeps the full message", async () => {
		const pi = session();
		const row = rowOf(thinking, text);
		expect(draw(row)).toEqual(["", " Here is the answer."]);
		expect(row.lastMessage?.content).toHaveLength(2);
		await pi.ctrlO();
		expect(draw(row)).toEqual(["", " Thinking...", "", " Here is the answer."]);
		await pi.ctrlO();
		expect(draw(row)).toEqual(["", " Thinking...", "", " Here is the answer."]);
		await pi.ctrlO();
		expect(draw(row)).toEqual(["", " Here is the answer."]);
	});

	it("thinking shown in full (Ctrl+T) stays at level 1", () => {
		session();
		const row = rowOf(thinking, text);
		row.setHideThinkingBlock(false);
		expect(draw(row)).toEqual(["", " Let me look around.", "", " Here is the answer."]);
	});

	it("loading the extension again (/reload) does not wrap pi's row twice", () => {
		const proto = AssistantMessageComponent.prototype;
		const before = [proto.updateContent, proto.render];
		hideThinking({ on: vi.fn() } as unknown as ExtensionAPI);
		expect([proto.updateContent, proto.render]).toEqual(before);
		session();
		expect(draw(rowOf(thinking, call))).toEqual([]);
	});
});

describe("Claude's notes between tool calls show as text", () => {
	hideThinking({ on: vi.fn() } as unknown as ExtensionAPI);
	const reasoning = { type: "thinking", thinking: "Private reasoning.", thinkingSignature: REASONING_SIGNATURE };
	const note = { type: "thinking", thinking: "Found the bug in m1.py.\n\n", thinkingSignature: NARRATION_SIGNATURE };
	const call = { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } };
	const message = (...content: object[]) => ({ role: "assistant", content, stopReason: "toolUse", timestamp: 0 }) as never;
	const rowOf = (hideThinking: boolean, ...content: object[]) => new AssistantMessageComponent(message(...content), hideThinking);
	const draw = (row: AssistantMessageComponent) => plain(row.render(80)).map((line) => line.replaceAll("\u00a0", " "));
	const shown = " Found the bug in m1.py. · summary";

	it("at every level, with the reasoning hidden as before; the row keeps the signed blocks", async () => {
		const pi = session();
		const row = rowOf(true, reasoning, note, call);
		expect(draw(row)).toEqual(["", shown]);
		await pi.ctrlO();
		expect(draw(row)).toEqual(["", " Thinking...", "", shown]);
		await pi.ctrlO();
		expect(draw(row)).toEqual(["", " Thinking...", "", shown]);
		expect(row.lastMessage?.content).toEqual([reasoning, note, call]);
	});

	it("with thinking shown in full (Ctrl+T), apart from the reasoning; only the mark is dim", () => {
		session();
		const row = rowOf(false, reasoning, note, call);
		expect(draw(row)).toEqual(["", " Private reasoning.", "", shown]);
		expect(row.render(80).at(-1)).toContain("\x1b[2m·\u00a0summary\x1b[22m");
	});

	it("once its signature arrives while streaming", () => {
		session();
		const row = rowOf(true, { ...note, thinkingSignature: "" });
		expect(draw(row)).toEqual(["", " Thinking..."]);
		row.updateContent(message(note), true);
		expect(draw(row)).toEqual(["", shown]);
	});

	it.each([
		["reasoning", reasoning],
		["no signature", { type: "thinking", thinking: "x" }],
		["a broken signature", { type: "thinking", thinking: "x", thinkingSignature: "%%%" }],
		["an empty note", { ...note, thinking: "" }],
	])("not for %s", (_what, block) => {
		session();
		expect(draw(rowOf(true, block, call))).toEqual([]);
	});
});
