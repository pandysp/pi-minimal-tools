import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { watchLabels } from "../narration";
import { NARRATION_SIGNATURE, REASONING_SIGNATURE, signature } from "./helpers/signatures";

describe("a change to how Anthropic labels Claude's notes is an error, not a silent loss", () => {
	function session() {
		const handlers: Record<string, (event: unknown, ctx: unknown) => void> = {};
		watchLabels({ on: (name: string, handler: never) => (handlers[name] = handler) } as unknown as ExtensionAPI);
		const notify = vi.fn();
		const ctx = { ui: { notify } };
		return {
			notify,
			start: () => handlers.session_start!({}, ctx),
			end: (block: object, message: object = {}) =>
				handlers.message_end!({ message: { role: "assistant", provider: "anthropic", content: [{ type: "thinking", thinking: "x", ...block }], ...message } }, ctx),
		};
	}
	const changed = { thinkingSignature: signature("progress") };

	it("once per session", () => {
		const s = session();
		s.end(changed);
		s.end(changed);
		expect(s.notify).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("needs an update"), "error");
		s.start();
		s.end(changed);
		expect(s.notify).toHaveBeenCalledTimes(2);
	});

	it.each([
		["a note", { thinkingSignature: NARRATION_SIGNATURE }],
		["reasoning", { thinkingSignature: REASONING_SIGNATURE }],
		["an interrupted block without a signature", { thinkingSignature: "" }],
		["redacted reasoning", { ...changed, redacted: true }],
		["another provider's signature", changed, { provider: "openai" }],
		["a user message", changed, { role: "user", content: "hi" }],
	])("not for %s", (_what, block, message = {}) => {
		const s = session();
		s.end(block, message);
		expect(s.notify).not.toHaveBeenCalled();
	});
});
