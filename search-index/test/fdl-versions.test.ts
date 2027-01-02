import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fdl } from "static-db-builder/source/fdl";

const root = "https://example.invalid/gov_documents/";
const dataset = { name: "gov_documents", id: "00000000-0000-7000-8000-000000000001" };
const old = "01900000-0000-7000-8000-000000000002";
const current = "01900000-0000-7000-8000-000000000003";
const schema = "https://fdl.queria.io/schemas/v2/";

test("旧版だけの目録と移行後の目録で、索引が指定版の Iceberg カタログを開く", async (t) => {
  const files = new Map<string, string>();
  function release(name: string, commit: string, legacy: boolean) {
    const path = `datapackage-${commit}.json`;
    const body = JSON.stringify({
      ...dataset, $schema: schema + "manifest.json", "fdl:commit": commit,
      created: "2026-12-31T00:00:00Z", resources: [],
    });
    files.set(root + path, body);
    return {
      name, path, "fdl:commit": commit,
      hash: "sha256:" + createHash("sha256").update(body).digest("hex"),
      ...(legacy ? { "fdl:version": name } : {}),
    };
  }
  const resources = [release("1.9.1", old, true)];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === root + "datapackage.json") {
      return Response.json({ ...dataset, $schema: schema + "catalog.json", profile: "data-package-catalog", resources });
    }
    assert.ok(files.has(url), url);
    return new Response(files.get(url));
  });

  // FDL の版解決・ハッシュ検証は実物を使い、DuckDB に渡す SQL を確認する。
  async function check(expected: string, version?: string) {
    const sql: string[] = [];
    const db = {
      run: async (query: string) => sql.push(query),
      runAndReadAll: async () => ({ getRows: () => [] }),
    };
    const source = fdl(root, { schema: "search", version });
    const snapshot = await source.snapshot({ db, table: "documents", requested: [] });
    assert.equal(snapshot.version, expected);
    assert.ok(sql.some((q) => q.startsWith("ATTACH ") && q.includes(`'${root}rest/${expected}'`)));
  }
  await check(old);
  resources.push(release("2.0.0", current, false));
  await check(old, "1.9.1");
  await check(current, "2.0.0");
  await check(current);
});
