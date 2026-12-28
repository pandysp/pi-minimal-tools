/** The readable header of Anthropic's thinking signatures, as seen in real sessions, with dummy bytes for the rest. */
export const signature = (kind: string) =>
	Buffer.concat([Buffer.from([8, 4, 18, 96, 10, 17, 8, 36, 24, 2, 56, 1, 66, kind.length]), Buffer.from(kind), Buffer.alloc(80, 7)]).toString("base64");

export const NARRATION_SIGNATURE = signature("narration");
export const REASONING_SIGNATURE = signature("thinking");
