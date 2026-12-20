// node --test: what the status file says about Import files and the menu entries.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseStatus } from "./model.ts";

await test("a server that does not say leaves Import files and the menu unknown", () => {
	const status = parseStatus(JSON.stringify({ server: "old", ok: true }));
	assert.equal(status?.importFiles, null);
	assert.equal(status?.menu, null);
});

await test("Import files and the menu's last use are read as the server writes them", () => {
	const status = parseStatus(JSON.stringify({ importFiles: false, menu: { at: 1700000000, what: "Convert to PDF" } }));
	assert.equal(status?.importFiles, false);
	assert.deepEqual(status?.menu, { at: 1700000000, what: "Convert to PDF" });
	assert.equal(parseStatus(JSON.stringify({ importFiles: "yes", menu: { at: 1 } }))?.importFiles, null);
	assert.equal(parseStatus(JSON.stringify({ importFiles: true, menu: null }))?.menu, null);
});
