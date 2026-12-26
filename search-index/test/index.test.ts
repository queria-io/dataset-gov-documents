import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { before, test } from "node:test";

import { createClient } from "static-db-builder/client";

const here = import.meta.dirname;
const out = join(here, "out");

const bytesOf = (data: Uint8Array) => new Uint8Array(data).buffer;

const open = async () => {
  const { search } = await import("../sdb.generated.ts");
  const files = (path: string) => readFile(join(out, path)).then(bytesOf, () => null);
  return createClient(search, {
    files,
    range: async (path: string, offset: number, length: number) =>
      bytesOf((await readFile(join(out, path))).subarray(offset, offset + length)),
  });
};

type Db = Awaited<ReturnType<typeof open>>;

// 読む側と同じ式で表を選ぶ
const postingsOf = (db: Db, term: string) => {
  const [first = 0, second = 0] = Array.from(term, (char) => char.codePointAt(0) ?? 0);
  const part = ((first + second) % 8) as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  return db[`search_postings_${part}`].byTerm(term);
};

before(() => execFileSync(join(here, "../node_modules/.bin/sdb"), ["deploy"], { cwd: here }));

test("同じ PDF は 1 件にし、新しい資料から順にページの番号を振る", async () => {
  const db = await open();
  const documents = await db.search_documents.all();
  assert.deepEqual(
    documents.map((d) => [d.first_page_id, d.page_count, d.kind, d.document_year]),
    [
      [1, 1, "council_material", 2025],
      [2, 2, "white_paper", 2024],
      [4, 1, "plans", 0],
    ],
  );
  const fileOf = async (id: number) => (await db.search_document_files.byId(id))[0];
  assert.equal((await fileOf(1))?.document_date, "2025-04-01");
  assert.equal((await fileOf(4))?.url, "https://example.go.jp/moved.pdf");
});

test("資料の id から first_page_id を引ける", async () => {
  const db = await open();
  assert.deepEqual(await db.search_document_ids.byId("0123456789abcdef"), [
    { id: "0123456789abcdef", first_page_id: 4 },
  ]);
});

test("2 文字の組から、ページの番号の差と回数を引ける", async () => {
  const db = await open();
  const [hit] = await postingsOf(db, "手不");
  assert.deepEqual([hit?.page_count, hit?.pages], [3, "1A1A1B"]);
  // 全角の英字は半角の小文字で引く
  assert.equal((await postingsOf(db, "dx"))[0]?.pages, "3A");
});

test("ページの本文と、出てくる統計と法律を引ける", async () => {
  const [page] = await (await open()).search_pages_2.byId(2);
  assert.equal(page?.text, "建設業の人手不足が続く");
  assert.deepEqual(
    JSON.parse(page?.statistics ?? "").map((s: { statistic: string }) => s.statistic),
    ["労働力調査", "建設工事施工統計調査"],
  );
  assert.deepEqual(JSON.parse(page?.laws ?? ""), [{ law_id: "324AC0000000100", law_title: "建設業法" }]);
});

test("資料から、出てくる統計・法律・国の事業を種類ごとに引ける", async () => {
  const rows = await (await open()).search_document_links.byId(2);
  const linksOf = (kind: string) => JSON.parse(rows.find((row) => row.kind === kind)?.links ?? "[]");
  assert.deepEqual(
    linksOf("laws").map((link: { target: string; page_count: number; page: number }) => [
      link.target,
      link.page_count,
      link.page,
    ]),
    [
      ["laws/324AC0000000100", 2, 1],
      ["laws/322AC0000000049", 1, 2],
    ],
  );
  assert.equal(linksOf("datasets")[0].target, "datasets/e_stat/labor");
  assert.equal(linksOf("budget-projects")[0].page, 2);
});

test("法律や国の事業から、出てくる資料を新しい順に引ける", async () => {
  const db = await open();
  const titlesOf = async (target: string) =>
    JSON.parse((await db.search_link_documents.byTarget(target))[0]?.documents ?? "[]").map(
      (document: { title: string }) => document.title,
    );
  assert.deepEqual(await titlesOf("laws/324AC0000000100"), ["資料1 建設業の現状", "令和6年版 国土交通白書"]);
  // シートが挙げているだけで、本文に名前の無い資料も返す
  assert.deepEqual(await titlesOf("budget-projects/1234"), ["令和6年版 国土交通白書", "計画"]);
});
