// FDL v2 で公開しているデータセットの 1 つのバージョンを読む。
// カタログ commits/<ID>.db は公開の後に変わらないので、作っている間に更新があっても同じ行を読む
import { describeSource, type SourcePlugin } from "static-db-builder/build";

type Version = { "fdl:version": string; "fdl:commit": string; created: string };

const versionOf = async (url: string, version?: string) => {
  const response = await fetch(`${url}datapackage.json`);
  if (!response.ok) throw Error(`${response.status} ${url}datapackage.json`);
  const { resources } = (await response.json()) as { resources: Version[] };
  const found = version
    ? resources.find((r) => r["fdl:commit"] === version || r["fdl:version"] === version)
    : resources.at(-1);
  if (!found) throw Error(`${url} has no version ${version ?? ""}`);
  return found;
};

export const dataset = (url: string, version?: string): SourcePlugin => ({
  async snapshot({ db, schema, table, requested }) {
    if (!table) throw Error("missing table");
    const { "fdl:commit": commit, created } = await versionOf(url, version);
    await db.run("INSTALL ducklake; LOAD ducklake; INSTALL httpfs; LOAD httpfs");
    await db.run(`ATTACH 'ducklake:${url}commits/${commit}.db' AS dataset (READ_ONLY)`);
    const rows = await db.runAndReadAll(
      `select table_name from information_schema.tables where table_catalog = 'dataset' and table_schema = '${schema}'`,
    );
    const names = rows.getRows().map(([name]) => String(name));
    const wanted = names.filter((name) => name === table || requested.includes(name));
    const tables = await Promise.all(
      wanted.map(async (name) => {
        const relation = `dataset."${schema}"."${name}"`;
        return [name, { relation, schema: await describeSource(db, relation), stored: true }] as const;
      }),
    );
    return { version: commit, createdAt: created, primary: table, tables: Object.fromEntries(tables) };
  },
});
