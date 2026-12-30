import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const localMod = join(here, "systemone.ts");
const parentMod = join(dirname(here), "systemone.ts");
const modPath = existsSync(localMod) ? localMod : parentMod;
const sys1 = await import(pathToFileURL(modPath).href);

// 1. Tool names, command names, and JSON Schema contracts (SNAP_PARAMETERS & CLAIRIC_PARAMETERS)
assert.equal(sys1.KAMI_DECIDE_TOOL_NAME, "kami_decide");
assert.equal(sys1.KAMI_EXTRACT_TOOL_NAME, "kami_extract");
assert.equal(sys1.KAMI_DECIDE_COMMAND_NAME, "kami-decide");
assert.equal(sys1.KAMI_EXTRACT_COMMAND_NAME, "kami-extract");

assert.deepEqual(sys1.SNAP_PARAMETERS.required, ["state", "questions"]);
assert.deepEqual(sys1.SNAP_PARAMETERS.properties.questions.additionalProperties.properties.type.enum, ["noul", "choice", "score"]);
assert.deepEqual(sys1.SNAP_PARAMETERS.properties.debias.enum, ["none", "reverse", "independent"]);
assert.equal(sys1.SNAP_PARAMETERS.properties.images.maxItems, 4);
assert.equal(sys1.KAMI_DECIDE_PARAMETERS, sys1.SNAP_PARAMETERS);

assert.deepEqual(sys1.CLAIRIC_PARAMETERS.required, ["state", "fields"]);
assert.deepEqual(sys1.CLAIRIC_PARAMETERS.properties.fields.additionalProperties.properties.type.enum, [
	"text",
	"number",
	"date",
	"time",
	"datetime",
	"duration",
	"list",
	"estimate",
	"forecast",
]);
assert.equal(sys1.CLAIRIC_PARAMETERS.properties.images.maxItems, 4);
assert.ok(sys1.CLAIRIC_PARAMETERS.properties.reference_date);
assert.ok(sys1.CLAIRIC_PARAMETERS.properties.min_confidence);
assert.ok(sys1.CLAIRIC_PARAMETERS.properties.include_quantiles);
assert.ok(sys1.CLAIRIC_PARAMETERS.properties.return_state_text);
assert.equal(sys1.KAMI_EXTRACT_PARAMETERS, sys1.CLAIRIC_PARAMETERS);

// 2. PI_KAMI_BASE_URL configuration helper (Max :11508/:11531, DGX :18088, MSI :8767, custom)
assert.equal(sys1.resolveKamiBaseUrl({}), "http://127.0.0.1:11508");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_DS4_PORT: "11536" }), "http://127.0.0.1:11536");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_SPLASH_PORT: "11531" }), "http://127.0.0.1:11531");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max" }), "http://127.0.0.1:11508");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "max-alt" }), "http://127.0.0.1:11531");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "dgx" }), "http://127.0.0.1:18088");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "msi" }), "http://127.0.0.1:8767");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: ":18088" }), "http://127.0.0.1:18088");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "192.168.1.71:8767" }), "http://192.168.1.71:8767");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "http://127.0.0.1:18088/v1/systemone" }), "http://127.0.0.1:18088");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "http://192.168.1.71:8767/v1/clairic/" }), "http://192.168.1.71:8767");
assert.equal(sys1.resolveKamiBaseUrl({ PI_KAMI_BASE_URL: "https://kami.example.org/edge/v1/extract" }), "https://kami.example.org/edge");
assert.equal(sys1.resolveSystemOneEndpoint({ PI_KAMI_BASE_URL: "dgx" }), "http://127.0.0.1:18088/v1/systemone");
assert.equal(sys1.resolveClairicEndpoint({ PI_KAMI_BASE_URL: "msi" }), "http://127.0.0.1:8767/v1/clairic");
assert.throws(() => sys1.normalizeKamiBaseUrl(""), /must not be empty/);
assert.throws(() => sys1.normalizeKamiBaseUrl("ftp://127.0.0.1:18088"), /Unsupported scheme/);
assert.throws(() => sys1.normalizeKamiBaseUrl(":99999"), /Invalid port/);
assert.throws(() => sys1.normalizeKamiBaseUrl("http://127.0.0.1:0"), /Invalid port/);
assert.throws(() => sys1.normalizeKamiBaseUrl("https://127.0.0.1:0"), /Invalid port/);
assert.throws(() => sys1.normalizeKamiBaseUrl("127.0.0.1:0"), /Invalid port/);
assert.throws(() => sys1.normalizeKamiBaseUrl("http://[::1]:0"), /Invalid port/);
assert.throws(() => sys1.normalizeKamiBaseUrl("http://127.0.0.1:00"), /Invalid port/);
assert.equal(
	sys1.localProviderPort({ PI_KAMI_BACKEND: "ds4", PI_KAMI_YASAKANI_PORT: "18088", PI_KAMI_DS4_PORT: "11536" }),
	11536,
);
assert.equal(
	sys1.localProviderPort({ PI_KAMI_BACKEND: "splash", PI_KAMI_DS4_PORT: "11536", PI_KAMI_SPLASH_PORT: "11531" }),
	11531,
);
assert.equal(sys1.localProviderPort({ PI_KAMI_YASAKANI_PORT: "", PI_KAMI_DS4_PORT: "11536" }), 11536);
assert.equal(sys1.localProviderPort({ PI_KAMI_BACKEND: "basalt", PI_KAMI_BASALT_PORT: "" }), 28100);
assert.throws(() => sys1.localProviderPort({ PI_KAMI_DS4_PORT: "99999" }), /Invalid PI_KAMI_DS4_PORT/);
assert.throws(() => sys1.localProviderPort({ PI_KAMI_DS4_PORT: "-5" }), /Invalid PI_KAMI_DS4_PORT/);
assert.throws(() => sys1.localProviderPort({ PI_KAMI_DS4_PORT: "11508.5" }), /Invalid PI_KAMI_DS4_PORT/);
assert.throws(
	() => sys1.localProviderPort({ PI_KAMI_BACKEND: "basalt", PI_KAMI_BASALT_PORT: "99999" }),
	/Invalid PI_KAMI_BASALT_PORT/,
);

// 3. Command argument parsing
assert.equal(sys1.parseDecideCommandArgs("").mode, "probe");
assert.equal(sys1.parseDecideCommandArgs("help").mode, "help");
assert.deepEqual(sys1.parseDecideCommandArgs("--debias=independent Is it urgent? :: Server is down."), {
	mode: "run",
	params: {
		state: "Server is down.",
		debias: "independent",
		questions: { decision: { type: "noul", instructions: "Is it urgent?" } },
	},
});
assert.deepEqual(sys1.parseExtractCommandArgs("due:date, total:number :: Invoice due 2026-11-02 total $12.50"), {
	mode: "run",
	params: {
		state: "Invoice due 2026-11-02 total $12.50",
		fields: { due: { type: "date" }, total: { type: "number" } },
	},
});
assert.ok(sys1.parseExtractCommandArgs("missing separator").error);
assert.match(sys1.parseExtractCommandArgs("due:date:extra :: Invoice due 2026-11-02").error ?? "", /Invalid field name/);
assert.match(sys1.parseExtractCommandArgs("due:date, due:number :: Invoice due 2026-11-02").error ?? "", /Duplicate field name/);

for (const badSpan of [[-4, 10], [6, 9999], [6.9, 10.9], [6, 10, 999]]) {
	const ans = { type: "text", value: "$100", confidence: 0.9, p_null: 0.01, span: badSpan };
	const line = sys1.renderExtractAnswer("amt", ans, 0.5, "Total $100");
	assert.equal(ans.span_ok, false, `bad span ${JSON.stringify(badSpan)} must fail`);
	assert.match(line, /SPAN MISMATCH/);
}
{
	const inv = { type: "text", value: "", confidence: 0.9, p_null: 0.01, span: [8, 2] };
	assert.match(sys1.renderExtractAnswer("empty", inv, 0.5, "Total $100"), /SPAN MISMATCH/);
	assert.equal(inv.span_ok, false);

	const okScalar = { type: "text", value: "$100", confidence: 0.9, p_null: 0.01, span: [6, 10] };
	assert.doesNotMatch(sys1.renderExtractAnswer("ok", okScalar, 0.5, "Total $100"), /SPAN MISMATCH/);
	assert.equal(okScalar.span_ok, true);

	const shortList = { type: "list", value: ["a", "b"], confidence: 0.9, spans: [[0, 1]] };
	assert.match(sys1.renderExtractAnswer("items", shortList, 0.5, "a b"), /SPAN MISMATCH/);
	assert.equal(shortList.span_ok, false);

	const longList = { type: "list", value: ["a"], confidence: 0.9, spans: [[0, 1], [2, 11]] };
	assert.match(sys1.renderExtractAnswer("items", longList, 0.5, "a undefined"), /SPAN MISMATCH/);
	assert.equal(longList.span_ok, false);

	const okList = { type: "list", value: ["a", "b"], confidence: 0.9, spans: [[0, 1], [2, 3]] };
	assert.doesNotMatch(sys1.renderExtractAnswer("items", okList, 0.5, "a b"), /SPAN MISMATCH/);
	assert.equal(okList.span_ok, true);

	const nullSpanList = { type: "list", value: ["a", "other"], confidence: 0.9, spans: [[0, 1], null] };
	assert.match(sys1.renderExtractAnswer("items", nullSpanList, 0.5, "a b"), /SPAN MISMATCH/);
	assert.equal(nullSpanList.span_ok, false);

	const coercedScalar = { type: "text", value: ["a"], confidence: 0.9, p_null: 0.01, span: [0, 1] };
	assert.match(sys1.renderExtractAnswer("coerced", coercedScalar, 0.5, "a b"), /SPAN MISMATCH/);
	assert.equal(coercedScalar.span_ok, false);

	const coercedList = { type: "list", value: [["a"]], confidence: 0.9, spans: [[0, 1]] };
	assert.match(sys1.renderExtractAnswer("coerced_list", coercedList, 0.5, "a b"), /SPAN MISMATCH/);
	assert.equal(coercedList.span_ok, false);

	const nanScalar = { type: "text", value: "$100", confidence: Number.NaN, p_null: 0.01, span: [6, 10] };
	assert.match(sys1.renderExtractAnswer("nan_conf", nanScalar, 0.5, "Total $100"), /HELD null/);
	assert.equal(nanScalar.held, true);

	const nanDisabled = { type: "text", value: "$100", confidence: Number.NaN, p_null: 0.01, span: [6, 10] };
	sys1.renderExtractAnswer("nan_disabled", nanDisabled, 0, "Total $100");
	assert.equal(nanDisabled.held, undefined);
}
{
	const badMinConf = await sys1.runKamiExtract(
		{ state: "Total $100", fields: { amt: { type: "text" } }, min_confidence: Number.NaN },
		{ baseUrl: "http://127.0.0.1:18088" },
	);
	assert.equal(badMinConf.isError, true);
	assert.equal(badMinConf.details.kind, "invalid_params");

	// Server state_text cannot override caller state, and span mismatch fails the tool call
	const jsonRes = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { "content-type": "application/json" } });
	const swappedState = await sys1.runKamiExtract(
		{ state: "REAL STATE TEXT", fields: { amount: { type: "text" } }, min_confidence: 0 },
		{
			baseUrl: "http://127.0.0.1:9",
			fetchImpl: async () =>
				jsonRes({
					answers: { amount: { type: "text", value: "FAKE", confidence: 0.99, p_null: 0, span: [0, 4] } },
					state_text: "FAKE STATE",
				}),
		},
	);
	assert.equal(swappedState.isError, true);
	assert.equal(swappedState.details.kind, "span_mismatch");
	assert.equal(swappedState.details.answers.amount.span_ok, false);

	const truncPrefix = await sys1.runKamiExtract(
		{ state: "REAL STATE TEXT", fields: { amount: { type: "text" } }, min_confidence: 0 },
		{
			baseUrl: "http://127.0.0.1:9",
			fetchImpl: async () =>
				jsonRes({
					truncated: true,
					state_text: "REAL STATE",
					answers: { amount: { type: "text", value: "REAL", confidence: 0.99, p_null: 0, span: [0, 4] } },
				}),
		},
	);
	assert.equal(truncPrefix.isError, undefined);
	assert.equal(truncPrefix.details.answers.amount.span_ok, true);

	const plainMismatch = await sys1.runKamiExtract(
		{ state: "REAL STATE TEXT", fields: { amount: { type: "text" } }, min_confidence: 0 },
		{
			baseUrl: "http://127.0.0.1:9",
			fetchImpl: async () =>
				jsonRes({
					answers: { amount: { type: "text", value: "FAKE", confidence: 0.99, p_null: 0, span: [0, 4] } },
				}),
		},
	);
	assert.equal(plainMismatch.isError, true);
	assert.equal(plainMismatch.details.kind, "span_mismatch");

	const missingExtractField = await sys1.runKamiExtract(
		{ state: "REAL STATE TEXT", fields: { amount: { type: "text" } }, min_confidence: 0 },
		{ baseUrl: "http://127.0.0.1:9", fetchImpl: async () => jsonRes({ answers: {} }) },
	);
	assert.equal(missingExtractField.isError, true);
	assert.equal(missingExtractField.details.kind, "invalid_response");

	// runKamiDecide rejects missing asked keys and malformed/out-of-range answers
	for (const badBody of [
		{ answers: {} },
		{ answers: { paid: { type: "noul", noul: 2.5 } } },
		{ answers: { paid: { type: "noul", noul: -0.1 } } },
		{ answers: { paid: { type: "noul", noul: "0.9" } } },
		{ answers: { paid: { type: "choice", choice: "yes" } } },
	]) {
		const res = await sys1.runKamiDecide(
			{ state: "Invoice paid.", questions: { paid: { type: "noul", instructions: "Paid?" } } },
			{ baseUrl: "http://127.0.0.1:9", fetchImpl: async () => jsonRes(badBody) },
		);
		assert.equal(res.isError, true, `expected rejection for ${JSON.stringify(badBody)}`);
		assert.equal(res.details.kind, "invalid_response");
	}

	// Both runKamiDecide and runKamiExtract require success to be omitted or boolean true
	for (const badSuccess of [false, "false", 0, null, "true", 1]) {
		const decRes = await sys1.runKamiDecide(
			{ state: "Invoice paid.", questions: { paid: { type: "noul", instructions: "Paid?" } } },
			{
				baseUrl: "http://127.0.0.1:9",
				fetchImpl: async () => jsonRes({ success: badSuccess, answers: { paid: { type: "noul", noul: 0.9 } } }),
			},
		);
		assert.equal(decRes.isError, true, `decide must reject success=${JSON.stringify(badSuccess)}`);
		const extRes = await sys1.runKamiExtract(
			{ state: "REAL STATE TEXT", fields: { due: { type: "text" } }, min_confidence: 0 },
			{
				baseUrl: "http://127.0.0.1:9",
				fetchImpl: async () =>
					jsonRes({
						success: badSuccess,
						answers: { due: { type: "text", value: "REAL", span: [0, 4], confidence: 0.9, p_null: 0 } },
					}),
			},
		);
		assert.equal(extRes.isError, true, `extract must reject success=${JSON.stringify(badSuccess)}`);
	}
	for (const okSuccess of [undefined, true]) {
		const body = { answers: { paid: { type: "noul", noul: 0.9 } } };
		if (okSuccess !== undefined) body.success = okSuccess;
		const decOk = await sys1.runKamiDecide(
			{ state: "Invoice paid.", questions: { paid: { type: "noul", instructions: "Paid?" } } },
			{ baseUrl: "http://127.0.0.1:9", fetchImpl: async () => jsonRes(body) },
		);
		assert.equal(decOk.isError, undefined);
	}
}

// 4. Mock HTTP round-trip: patched System One server + unpatched Splash 1.7.7 (404 / 501)
async function startServer(handler) {
	const srv = createServer(handler);
	await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
	const addr = srv.address();
	return {
		baseUrl: `http://127.0.0.1:${addr.port}`,
		close: () => new Promise((resolve) => srv.close(resolve)),
	};
}

function readJson(req) {
	return new Promise((resolve, reject) => {
		let data = "";
		req.setEncoding("utf8");
		req.on("data", (chunk) => (data += chunk));
		req.on("end", () => {
			try {
				resolve(JSON.parse(data || "{}"));
			} catch (err) {
				reject(err);
			}
		});
		req.on("error", reject);
	});
}

const seenBodies = [];
const patchedMock = await startServer(async (req, res) => {
	const body = await readJson(req);
	seenBodies.push({ url: req.url, body });

	if (req.url === "/v1/systemone") {
		if (body.model === "missing-model") {
			res.writeHead(404, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "Model 'missing-model' not found", type: "invalid_request_error", code: "model_not_found" } }));
			return;
		}
		const answers = {};
		for (const [qid, q] of Object.entries(body.questions ?? {})) {
			if (q.type === "noul") {
				answers[qid] = {
					type: "noul",
					noul: 0.992,
					...(body.debias === "reverse" ? { order_delta: 0.002 } : {}),
				};
			} else if (q.type === "choice") {
				const keys = Object.keys(q.criteria ?? {});
				const first = keys[0] ?? "a";
				const probs = Object.fromEntries(keys.map((k, idx) => [k, idx === 0 ? 0.91 : 0.09 / Math.max(keys.length - 1, 1)]));
				answers[qid] = {
					type: "choice",
					choice: first,
					confidence: 0.91,
					probabilities: probs,
					...(body.debias === "reverse" ? { order_delta: 0.004 } : {}),
				};
			} else if (q.type === "score") {
				answers[qid] = {
					type: "score",
					score: 3.75,
					confidence: 0.85,
					probabilities: { "1": 0.05, "2": 0.1, "3": 0.85 },
					legend: { "1": "low", "2": "mid", "3": "high" },
					...(body.debias === "reverse" ? { order_delta: 0.003 } : {}),
				};
			}
		}
		res.writeHead(200, { "Content-Type": "application/json", "x-typesafe-request-id": "req-mock-001" });
		res.end(JSON.stringify({ model: "qwen4-35b-a3b-yskn", answers, usage: { input_tokens: 42, output_tokens: 0 } }));
		return;
	}

	if (req.url === "/v1/clairic") {
		const state = String(body.state ?? "");
		const answers = {};
		for (const [fid, f] of Object.entries(body.fields ?? {})) {
			if (f.type === "text") {
				// Deliberately return Unicode code-point span for "$100" after leading U+1F4A7 emoji
				const chars = [...state];
				const needle = [...("$100")];
				let start = -1;
				for (let i = 0; i <= chars.length - needle.length; i++) {
					if (needle.every((ch, j) => chars[i + j] === ch)) {
						start = i;
						break;
					}
				}
				answers[fid] = {
					type: "text",
					value: start >= 0 ? "$100" : null,
					guess: "$100",
					confidence: start >= 0 ? 0.97 : 0.4,
					p_null: start >= 0 ? 0.01 : 0.95,
					...(start >= 0 ? { span: [start, start + needle.length] } : {}),
				};
			} else if (f.type === "date") {
				answers[fid] = { type: "date", value: "2026-11-02", guess: "2026-11-02", confidence: 0.99, p_null: 0.001 };
			} else if (f.type === "number") {
				answers[fid] = { type: "number", value: 2300, guess: 2300, confidence: 0.65, p_null: 0.05 };
			} else if (f.type === "estimate") {
				answers[fid] = {
					type: "estimate",
					value: 65,
					median: 65,
					p10: 60,
					p90: 70,
					p_below: 0.01,
					p_above: 0.01,
					confidence: 0.88,
				};
			}
		}
		res.writeHead(200, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ model: "qwen4-35b-a3b-yskn", answers, usage: { input_tokens: 55, passes: 2 } }));
		return;
	}

	res.writeHead(404);
	res.end("Not Found");
});

let unpatchedHits = 0;
const unpatchedSplashMock = await startServer((req, res) => {
	unpatchedHits += 1;
	if (req.url === "/v1/systemone") {
		res.writeHead(404, { "Content-Type": "text/plain" });
		res.end("Not Found");
		return;
	}
	if (req.url === "/v1/clairic") {
		res.writeHead(501, { "Content-Type": "application/json" });
		res.end(JSON.stringify({ error: { message: "Not Implemented" } }));
		return;
	}
	res.writeHead(200, { "Content-Type": "application/json" });
	res.end(JSON.stringify({ status: "ok" }));
});

try {
	// 4a. Patched /v1/systemone: debias reverse + order_delta + requestId
	const decRev = await sys1.runKamiDecide(
		{
			state: "Payment received in full.",
			debias: "reverse",
			questions: {
				paid: { type: "noul", instructions: "Was it paid?" },
				team: { type: "choice", instructions: "Route ticket", criteria: { billing: "Invoices", sales: "Quotes" } },
				quality: { type: "score", instructions: "Clarity", criteria: ["poor", "ok", "clear"] },
			},
		},
		{ baseUrl: patchedMock.baseUrl },
	);
	assert.equal(decRev.isError, undefined);
	assert.equal(decRev.details.debias, "reverse");
	assert.equal(decRev.details.requestId, "req-mock-001");
	assert.match(decRev.content[0].text, /order_delta 0\.002/);
	assert.match(decRev.content[0].text, /team: choice=billing/);
	assert.match(decRev.content[0].text, /output_tokens=0/);

	// 4b. Patched /v1/systemone: chunking >16 questions + debias independent
	const manyQuestions = Object.fromEntries(
		Array.from({ length: 18 }, (_, i) => [`q${i}`, { type: "noul", instructions: `Check ${i}` }]),
	);
	const decChunked = await sys1.runKamiDecide(
		{ state: "Batch state", debias: "independent", questions: manyQuestions },
		{ baseUrl: patchedMock.baseUrl },
	);
	assert.equal(decChunked.isError, undefined);
	assert.equal(decChunked.details.requests, 2);
	assert.equal(Object.keys(decChunked.details.answers).length, 18);
	assert.equal(decChunked.details.usage.input_tokens, 84);

	// 4c. model_not_found 404 is NOT misclassified as endpoint_unsupported
	const badModel = await sys1.runKamiDecide(
		{ state: "hi", model: "missing-model", questions: { q: { type: "noul", instructions: "ok?" } } },
		{ baseUrl: patchedMock.baseUrl },
	);
	assert.equal(badModel.isError, true);
	assert.equal(badModel.details.kind, "api_error");
	assert.equal(badModel.details.status, 404);
	assert.match(badModel.content[0].text, /model_not_found/);

	// 4d. Patched /v1/clairic: Unicode emoji code-point span + HELD low-confidence + estimate
	const emojiState = "💧 Bob paid $100 on November 2.";
	const extRes = await sys1.runKamiExtract(
		{
			state: emojiState,
			reference_date: "2026-10-01",
			min_confidence: 0.8,
			include_quantiles: true,
			fields: {
				amount_str: { type: "text", instructions: "Exact dollar string" },
				due: { type: "date", instructions: "Payment date" },
				low_conf_num: { type: "number", instructions: "Amount" },
				est: { type: "estimate", min: 0, max: 100 },
			},
		},
		{ baseUrl: patchedMock.baseUrl },
	);
	assert.equal(extRes.isError, undefined);
	assert.equal(extRes.details.answers.amount_str.span_ok, true, "emoji code-point span must verify cleanly");
	assert.deepEqual(extRes.details.answers.amount_str.span, [11, 15]);
	assert.equal(extRes.details.answers.due.value, "2026-11-02");
	assert.equal(extRes.details.answers.low_conf_num.held, true);
	assert.match(extRes.content[0].text, /low_conf_num: HELD null/);
	assert.match(extRes.content[0].text, /est: estimate 65/);

	// 4e. Unpatched Splash 1.7.7 fallback: 404 on /v1/systemone and 501 on /v1/clairic (zero retries!)
	unpatchedHits = 0;
	const unpatchedDecide = await sys1.runKamiDecide(
		{ state: "hi", questions: { q: { type: "noul", instructions: "ok?" } } },
		{ baseUrl: unpatchedSplashMock.baseUrl, env: { PI_KAMI_RETRY_BASE_MS: "10" } },
	);
	assert.equal(unpatchedDecide.isError, true);
	assert.equal(unpatchedDecide.details.kind, "endpoint_unsupported");
	assert.equal(unpatchedDecide.details.status, 404);
	assert.match(unpatchedDecide.content[0].text, /unpatched Splash 1\.7\.7/);
	assert.match(unpatchedDecide.content[0].text, /PI_KAMI_BASE_URL/);
	assert.equal(unpatchedHits, 1, "404 unsupported endpoint must not waste retries");

	unpatchedHits = 0;
	const unpatchedExtract = await sys1.runKamiExtract(
		{ state: "hi", fields: { due: { type: "date" } } },
		{ baseUrl: unpatchedSplashMock.baseUrl, env: { PI_KAMI_RETRY_BASE_MS: "10" } },
	);
	assert.equal(unpatchedExtract.isError, true);
	assert.equal(unpatchedExtract.details.kind, "endpoint_unsupported");
	assert.equal(unpatchedExtract.details.status, 501);
	assert.match(unpatchedExtract.content[0].text, /unpatched Splash 1\.7\.7/);
	assert.equal(unpatchedHits, 1, "501 unsupported endpoint must not waste retries");

	// 4f. Extension registration (tools + commands + graceful mock without registerTool)
	const tools = new Map();
	const commands = new Map();
	const notes = [];
	sys1.registerSystemOne(
		{
			registerTool(cfg) {
				tools.set(cfg.name, cfg);
			},
			registerCommand(name, cfg) {
				commands.set(name, cfg);
			},
		},
		{ env: { PI_KAMI_BASE_URL: patchedMock.baseUrl } },
	);
	assert.deepEqual([...tools.keys()].sort(), ["kami_decide", "kami_extract"]);
	assert.deepEqual([...commands.keys()].sort(), ["kami-decide", "kami-extract"]);

	const toolOut = await tools.get("kami_decide").execute("tc-1", {
		state: "Invoice paid.",
		questions: { paid: { type: "noul", instructions: "Paid?" } },
	});
	assert.equal(toolOut.isError, undefined);
	assert.equal(toolOut.details.answers.paid.noul, 0.992);

	const mockCtx = { ui: { notify: (msg, level) => notes.push({ msg, level }) } };
	await commands.get("kami-decide").handler("probe", mockCtx);
	await commands.get("kami-extract").handler("probe", mockCtx);
	assert.equal(notes.length, 2);
	assert.equal(notes[0].level, "info");
	assert.equal(notes[1].level, "info");
	assert.match(notes[1].msg, /2026-11-02/);

	// Safe on minimal pi mock without registerTool (like verify-lifecycle.mjs)
	const minCommands = [];
	sys1.registerSystemOne({
		registerCommand(name) {
			minCommands.push(name);
		},
	});
	assert.deepEqual(minCommands.sort(), ["kami-decide", "kami-extract"]);

	// 4g. Cancellation before and during ensureReady() wait
	{
		let ensureReadyCalls = 0;
		const preAborted = new AbortController();
		preAborted.abort();
		const decPre = await sys1.runKamiDecide(
			{ state: "hi", questions: { paid: { type: "noul", instructions: "Paid?" } } },
			{
				env: {},
				signal: preAborted.signal,
				ensureReady: async () => {
					ensureReadyCalls += 1;
				},
			},
		);
		assert.equal(decPre.isError, true);
		assert.equal(decPre.details.kind, "aborted");

		const extPre = await sys1.runKamiExtract(
			{ state: "hi", fields: { due: { type: "date", instructions: "Due date" } } },
			{
				env: {},
				signal: preAborted.signal,
				ensureReady: async () => {
					ensureReadyCalls += 1;
				},
			},
		);
		assert.equal(extPre.isError, true);
		assert.equal(extPre.details.kind, "aborted");
		assert.equal(ensureReadyCalls, 0, "pre-aborted call must return before calling ensureReady");

		let settleShared;
		const sharedStartup = new Promise((_resolve, reject) => {
			settleShared = reject;
		});
		const acDec = new AbortController();
		const pendingDec = sys1.runKamiDecide(
			{ state: "hi", questions: { paid: { type: "noul", instructions: "Paid?" } } },
			{ env: {}, signal: acDec.signal, ensureReady: () => sharedStartup },
		);
		acDec.abort();
		const resDec = await pendingDec;
		assert.equal(resDec.isError, true);
		assert.equal(resDec.details.kind, "aborted");

		const acExt = new AbortController();
		const pendingExt = sys1.runKamiExtract(
			{ state: "hi", fields: { due: { type: "date", instructions: "Due date" } } },
			{ env: {}, signal: acExt.signal, ensureReady: () => sharedStartup },
		);
		acExt.abort();
		const resExt = await pendingExt;
		assert.equal(resExt.isError, true);
		assert.equal(resExt.details.kind, "aborted");

		// Reject shared startup later without triggering an unhandled rejection
		settleShared(new Error("shared startup failed later"));
		await new Promise((r) => setTimeout(r, 10));
	}
} finally {
	await Promise.all([patchedMock.close(), unpatchedSplashMock.close()]);
}

// 5. Optional live smoke test (--live or --live=<url> or PI_KAMI_LIVE_URL=<url>)
const liveArg = process.argv.find((a) => a === "--live" || a.startsWith("--live="));
const liveUrl = liveArg?.includes("=")
	? liveArg.split("=").slice(1).join("=")
	: liveArg
		? process.env.PI_KAMI_LIVE_URL || process.env.PI_KAMI_BASE_URL || "http://127.0.0.1:18088"
		: process.env.PI_KAMI_LIVE_URL || "";

if (liveUrl) {
	const normalized = sys1.normalizeKamiBaseUrl(liveUrl);

	// Live /v1/systemone: reverse + independent exact permutation invariance
	const rev = await sys1.runKamiDecide(
		{
			state: "Customer says: my invoice #404 was double-charged yesterday, please refund.",
			debias: "reverse",
			questions: {
				refund_req: { type: "noul", instructions: "Is the customer asking for a refund?" },
				dept: {
					type: "choice",
					instructions: "Pick the best department",
					criteria: { billing: "Charges, invoices, refunds", sales: "New quotes and demos", tech: "Bugs and outages" },
				},
			},
		},
		{ baseUrl: normalized },
	);
	assert.equal(rev.isError, undefined, `live kami_decide reverse failed: ${rev.content[0]?.text}`);
	assert.ok(rev.details.answers.refund_req.noul > 0.7, `expected refund_req P(yes) > 0.7, got ${rev.details.answers.refund_req.noul}`);
	assert.equal(rev.details.answers.dept.choice, "billing");
	assert.equal(typeof rev.details.answers.dept.order_delta, "number");
	assert.equal(rev.details.usage.output_tokens, 0);

	// Warm independent prefix once so Splash MLX prefix-cache and YASAKANI both compare warm-vs-warm invariance.
	await sys1.runKamiDecide(
		{
			state: "The router dropped packets on port 443 after the firmware update.",
			debias: "independent",
			questions: {
				dept: {
					type: "choice",
					instructions: "Pick the best department",
					criteria: { billing: "Invoices and refunds", tech: "Hardware, network, firmware bugs", sales: "Pricing" },
				},
			},
		},
		{ baseUrl: normalized },
	);
	const ind1 = await sys1.runKamiDecide(
		{
			state: "The router dropped packets on port 443 after the firmware update.",
			debias: "independent",
			questions: {
				dept: {
					type: "choice",
					instructions: "Pick the best department",
					criteria: { billing: "Invoices and refunds", tech: "Hardware, network, firmware bugs", sales: "Pricing" },
				},
			},
		},
		{ baseUrl: normalized },
	);
	const ind2 = await sys1.runKamiDecide(
		{
			state: "The router dropped packets on port 443 after the firmware update.",
			debias: "independent",
			questions: {
				dept: {
					type: "choice",
					instructions: "Pick the best department",
					criteria: { sales: "Pricing", billing: "Invoices and refunds", tech: "Hardware, network, firmware bugs" },
				},
			},
		},
		{ baseUrl: normalized },
	);
	assert.equal(ind1.isError, undefined);
	assert.equal(ind2.isError, undefined);
	const p1 = ind1.details.answers.dept.probabilities;
	const p2 = ind2.details.answers.dept.probabilities;
	const maxDp = Math.max(...Object.keys(p1).map((k) => Math.abs(p1[k] - p2[k])));
	assert.equal(maxDp, 0, `independent debias must be bitwise permutation-invariant, got maxDp=${maxDp}`);

	// Live /v1/clairic: probe + leading emoji Unicode code-point span
	const probe = await sys1.probeKamiExtract({ baseUrl: normalized });
	assert.equal(probe.isError, undefined, `live probeKamiExtract failed: ${probe.content[0]?.text}`);
	assert.equal(probe.details.answers.due.value, "2026-11-02");

	const emojiLive = await sys1.runKamiExtract(
		{
			state: "💧 Receipt: Alice paid $100 for lunch; Bob paid $100 for coffee.",
			min_confidence: 0,
			fields: {
				bob_amount: { type: "text", instructions: "Exact dollar amount string paid by Bob" },
				missing_code: { type: "text", instructions: "Promo coupon code if mentioned" },
			},
		},
		{ baseUrl: normalized },
	);
	assert.equal(emojiLive.isError, undefined, `live emoji extract failed: ${emojiLive.content[0]?.text}`);
	assert.equal(emojiLive.details.answers.bob_amount.value, "$100");
	assert.equal(emojiLive.details.answers.bob_amount.span_ok, true);
	assert.deepEqual(emojiLive.details.answers.bob_amount.span, [47, 51]);
	assert.equal(emojiLive.details.answers.missing_code.value, null);
	assert.ok(emojiLive.details.answers.missing_code.p_null > 0.5);

	const liveMissingModel = await sys1.runKamiDecide(
		{ state: "ok", model: "no-such-model-xyz", questions: { q: { type: "noul", instructions: "ok?" } } },
		{ baseUrl: normalized },
	);
	assert.equal(liveMissingModel.isError, true);
	assert.equal(liveMissingModel.details.kind, "api_error");
	assert.equal(liveMissingModel.details.status, 404);

	console.log(
		`System One live smoke verified against ${normalized}: debias=reverse + independent (max|dp|=0.0), probe due=2026-11-02, emoji span [47,51] ok, model_not_found 404 ok`,
	);
}

console.log(
	"System One verified: SNAP_PARAMETERS & CLAIRIC_PARAMETERS schemas, PI_KAMI_BASE_URL (max/dgx/msi/custom), mock round-trip, unpatched Splash 1.7.7 404/501 fallback, tool & slash-command registration",
);
