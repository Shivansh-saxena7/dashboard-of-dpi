// node lib/notesCache.test.mjs
import assert from "node:assert/strict";
const { getCachedNotes, setCachedNotes, clearNotesCache, NOTES_CACHE_MS } = await import("./notesCache.ts");
let n = 0;
assert.equal(getCachedNotes("h1", 0), null); n++;
setCachedNotes("h1", [{ id: "a" }], 1000);
assert.deepEqual(getCachedNotes("h1", 1000 + NOTES_CACHE_MS - 1), [{ id: "a" }], "reopen within a minute: cached"); n++;
assert.equal(getCachedNotes("h2", 1000), null, "another lead: not cached"); n++;
assert.equal(getCachedNotes("h1", 1000 + NOTES_CACHE_MS), null, "after a minute: asks again"); n++;
setCachedNotes("h1", [{ id: "a" }], 5000); clearNotesCache();
assert.equal(getCachedNotes("h1", 5001), null, "realtime change clears"); n++;
console.log(`notesCache: PASS ${n}`);
