import { isDeepStrictEqual } from "node:util";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { REPO, copySession, runPi, tempDir } from "./helpers/pi";

const FIXTURES = join(REPO, "test/fixtures");


// Compare every field and every attempt, but never print raw provider requests on failure.
// pi session 01a20104 · 2026-11-22
function expectSameRequests(ext: unknown[], stock: unknown[]) {
	expect(ext.length, "number of provider requests").toBe(stock.length);
	for (let i = 0; i < stock.length; i++) expect(isDeepStrictEqual(ext[i], stock[i]), `request ${i + 1} differs`).toBe(true);
}

// Real pi calls the real model: allow minutes, not vitest's default 5 seconds.
describe("rule 1: the model is sent exactly what it would be sent without the extension", { timeout: 300_000 }, () => {
	it("a resumed session with bash and read history sends the identical request, codemode switched on", async () => {
		// codemode on explicitly, so its description and active state are part of the comparison.
		const cwd = tempDir("r71", { defaultTools: ["+codemode"] });
		const run = async (withExtension: boolean) =>
			(await runPi({ cwd, prompt: "Reply with just: ok", withExtension, session: copySession("session-bash-read.jsonl", cwd) })).requests;
		const [ext, stock] = [await run(true), await run(false)];
		expect(JSON.stringify(stock).includes('"codemode"')).toBe(true);
		expectSameRequests(ext, stock);
	});

	it("dedicated grep/find/ls declarations and recorded results are identical with the tools enabled", async () => {
		const cwd = tempDir("look-tools", { defaultTools: ["+codemode", "+grep", "+find", "+ls"] });
		const run = async (withExtension: boolean) =>
			(await runPi({ cwd, prompt: "Reply with just: ok", withExtension, session: copySession("session-look.jsonl", cwd) })).requests;
		const [stock, ext] = [await run(false), await run(true)];
		// With a Claude subscription, pi sends some tools under Claude Code's names: "Grep".
		for (const name of ["grep", "find", "ls"]) expect(JSON.stringify(stock).toLowerCase().includes(`"name":"${name}"`), name).toBe(true);
		expectSameRequests(ext, stock);
	});

	it("switching tools off in settings stays respected (no tool gets switched back on)", async () => {
		// Same directory for both runs: its path is part of the system prompt.
		const cwd = tempDir("r74", { defaultTools: ["read"] });
		const run = async (withExtension: boolean) => (await runPi({ cwd, prompt: "Reply with just: ok", withExtension })).requests;
		const [stock, ext] = [await run(false), await run(true)];
		expectSameRequests(ext, stock);
	});

	it("built-in codemode switched off in settings stays off", async () => {
		const cwd = tempDir("no-codemode", { extensions: ["-builtin:codemode"], defaultTools: ["+codemode"] });
		const run = (withExtension: boolean) => runPi({ cwd, prompt: "Reply with just: ok", withExtension });
		const [stock, ext] = [await run(false), await run(true)];
		// The extension does not bring codemode back, not even as an inactive tool.
		expect(ext.codemode).toEqual(["none"]);
		expect(JSON.stringify(stock.requests).includes('"codemode"')).toBe(false);
		expectSameRequests(ext.requests, stock.requests);
	});

	it("codemode scripts run their tools and keep stored values across calls, as without the extension", async () => {
		const prompt =
			'Use the codemode tool twice, one call after the other. First script: store("mark", 42); const r = await tools.bash({ command: "echo cm-$((6*7))" }); return r.output; Second script: return "stored=" + load("mark"); Then reply with just: done';
		for (const withExtension of [false, true]) {
			const cwd = tempDir(withExtension ? "cm-ext" : "cm-stock", { defaultTools: ["+codemode"] });
			const { requests } = await runPi({ cwd, prompt, withExtension });
			expect(/cm-42.*stored=42/s.test(JSON.stringify(requests.at(-1))), withExtension ? "extension" : "stock").toBe(true);
		}
	});

	it("bash honours the user's shell, command prefix and session directory", async () => {
		const prompt =
			'Use the bash tool exactly once to run: echo "prefix=$PI_PREFIX_MARK shell=$PI_SHELL_MARK" && pwd -P . Then reply with just: done';
		const lastRequest = async (withExtension: boolean) => {
			const cwd = tempDir(withExtension ? "r73-ext" : "r73-stock", {
				shellCommandPrefix: "export PI_PREFIX_MARK=applied",
				shellPath: join(FIXTURES, "marking-shell.sh"),
			});
			const { requests } = await runPi({ cwd, prompt, withExtension });
			return { cwd, request: requests.at(-1) };
		};
		const stock = await lastRequest(false);
		const ext = await lastRequest(true);
		for (const [label, { cwd, request }] of [["stock", stock], ["extension", ext]] as const) {
			const text = JSON.stringify(request);
			expect(text.includes(`prefix=applied shell=applied\\n${cwd}`), `${label}: marked shell output followed by pwd`).toBe(true);
		}
	});

	it("a broken settings file: pi warns and carries on exactly as without the extension", async () => {
		// A malformed project file cannot exclude an installed copy. Turn off discovery for
		// both arms; the other cases run with the user's full setup.
		const cwd = tempDir("broken-settings");
		writeFileSync(join(cwd, ".pi/settings.json"), "{ broken json");
		const run = (withExtension: boolean) => runPi({ cwd, prompt: "Reply with just: ok", withExtension, flags: ["--no-extensions"] });
		const stock = await run(false);
		const ext = await run(true);
		for (const arm of [stock, ext]) expect(arm.printed.includes("Warning: Invalid settings file")).toBe(true);
		expectSameRequests(ext.requests, stock.requests);
	});
});
