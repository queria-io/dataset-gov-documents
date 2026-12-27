import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { before, test } from "node:test";

import { createClient } from "static-db-builder/client";

import { matchesOf, postingPartOf, wordsOf } from "../words.ts";

const here = import.meta.dirname;
const out = join(here, "out");
const bytesOf = (data: Uint8Array) => new Uint8Array(data).buffer;

const open = async () => {
  const { search } = await import("../sdb.generated.ts");
  return createClient(search, {
    files: (path: string) => readFile(join(out, path)).then(bytesOf, () => null),
    range: async (path: string, offset: number, length: number) =>
      bytesOf((await readFile(join(out, path))).subarray(offset, offset + length)),
  });
};

before(() => execFileSync(join(here, "../../node_modules/.bin/sdb"), ["deploy"], { cwd: here }));

test("検索語を、複数形・略称・アクセント記号によらず同じ語にする", () => {
  assert.deepEqual(wordsOf("U.S. Policies on the taxes"), ["us", "policy", "tax"]);
  assert.deepEqual(wordsOf("Erdoğan's status, analysis & classes"), ["erdogan", "status", "analysis", "class"]);
  assert.deepEqual(wordsOf("the a"), []);
});

test("本文の中で検索語が当たる位置を返す", () => {
  const text = "U.S. policies: The Policy of Erdoğan";
  assert.deepEqual(
    matchesOf(text, wordsOf("us policy erdogan")).map(({ start, end }) => text.slice(start, end)),
    ["U.S.", "policies", "Policy", "Erdoğan"],
  );
});

test("新しいレポートから順にページの番号を振る", async () => {
  const db = await open();
  assert.deepEqual(
    (await db.search_documents.all()).map((d) => [d.first_page_id, d.page_count, d.kind, d.issue]),
    [
      [1, 2, "R", "R10001"],
      [3, 1, "IN", "IN10002"],
    ],
  );
  assert.deepEqual(await db.search_document_ids.byId("IN10002"), [{ id: "IN10002", first_page_id: 3 }]);
  assert.deepEqual(JSON.parse((await db.search_document_files.byId(1))[0]?.topics ?? ""), [
    "Foreign Affairs",
    "Economic Policy",
  ]);
});

test("本文の語はすべて、同じ語を検索語にして引ける", async () => {
  const db = await open();
  const postingsOf = async (term: string) =>
    (await db[`search_postings_${postingPartOf(term)}`].byTerm(term))[0]?.pages;
  assert.equal(await postingsOf("export"), "1B2A");
  assert.equal(await postingsOf("policy"), "1A2A");
  const texts = (await Promise.all([1, 2, 3].map((id) => db[`search_pages_${id as 1 | 2 | 3}`].byId(id)))).flat();
  const words = [...new Set(texts.flatMap((page) => wordsOf(page.text)))];
  assert.ok(words.length > 10);
  for (const word of words) assert.ok(await postingsOf(word), word);
});
