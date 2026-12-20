// node --test: what the status file says about Import files and the menu entries.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseRequestFile, parseStatus, requestId, requestPath, requestText, switchAsked } from "./model.ts";

await test("a server that does not say leaves Import files and the menu unknown", () => {
	const status = parseStatus(JSON.stringify({ server: "old", ok: true }));
	assert.equal(status?.importFiles, null);
	assert.equal(status?.menu, null);
	assert.equal(status?.keepHandwriting, null);
});

await test("Keep handwriting is read as the server writes it, and nothing else counts", () => {
	assert.equal(parseStatus(JSON.stringify({ keepHandwriting: true }))?.keepHandwriting, true);
	assert.equal(parseStatus(JSON.stringify({ keepHandwriting: false }))?.keepHandwriting, false);
	assert.equal(parseStatus(JSON.stringify({ keepHandwriting: "on" }))?.keepHandwriting, null);
});

await test("Import files and the menu's last use are read as the server writes them", () => {
	const status = parseStatus(JSON.stringify({ importFiles: false, menu: { at: 1700000000, what: "Convert to PDF" } }));
	assert.equal(status?.importFiles, false);
	assert.deepEqual(status?.menu, { at: 1700000000, what: "Convert to PDF" });
	assert.equal(parseStatus(JSON.stringify({ importFiles: "yes", menu: { at: 1 } }))?.importFiles, null);
	assert.equal(parseStatus(JSON.stringify({ importFiles: true, menu: null }))?.menu, null);
});

await test("requests are files only for a server that says so", () => {
	assert.equal(parseStatus(JSON.stringify({ server: "old" }))?.requestFiles, false);
	assert.equal(parseStatus(JSON.stringify({ requestFiles: true }))?.requestFiles, true);
	assert.equal(parseStatus(JSON.stringify({ requestFiles: "yes" }))?.requestFiles, false);
});

await test("a request's file is named for its id and read back as written", () => {
	const id = requestId(1766000000000, 0.123456789);
	assert.match(id, /^[a-z0-9]{1,32}$/);
	assert.equal(requestPath(id), `reMarkable/rmObsidian requests/${id}.json`);
	assert.equal(requestPath("A1"), null);
	assert.equal(requestPath("a/1"), null);
	assert.equal(requestPath("a".repeat(33)), null);
	const request = { id, type: "importFiles" as const, target: "on", at: 1766000000000 };
	assert.deepEqual(parseRequestFile(`${id}.json`, requestText(request)), request);
	assert.equal(parseRequestFile("other.json", requestText(request)), null);
	assert.equal(parseRequestFile(`${id}.json`, "{"), null);
	assert.equal(parseRequestFile("a1.json", JSON.stringify({ id: "a1", type: "nothing" })), null);
});

await test("of two switches of one kind the newer stands", () => {
	const requests = [
		{ id: "b", type: "importFiles" as const, target: "off", at: 2000 },
		{ id: "a", type: "importFiles" as const, target: "on", at: 3000 },
		{ id: "c", type: "keepHandwriting" as const, target: "on", at: 1000 },
	];
	assert.equal(switchAsked(requests, "importFiles"), true);
	assert.equal(switchAsked(requests, "keepHandwriting"), true);
	assert.equal(switchAsked([], "importFiles"), null);
});
