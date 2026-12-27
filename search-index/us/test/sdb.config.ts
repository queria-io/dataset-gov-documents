// テスト用の小さな索引。fixture/ の CSV から、公開中の表と同じ形の表と索引を作る (pnpm test)
import type { Config } from "static-db-builder/config";
import { local } from "static-db-builder/host/local";
import { csv } from "static-db-builder/source/csv";
import { views } from "static-db-builder/source/views";

import { config, withTables } from "../tables.ts";

export default {
  ...config,
  source: withTables(
    views(csv({ documents_csv: "fixture/documents.csv", pages_csv: "fixture/pages.csv" }), {
      // CSV の列はすべて文字列なので、型を付け直す
      documents: `
        select * replace (string_split(topics, '|') as topics, first_published_date::date as first_published_date,
          latest_published_date::date as latest_published_date, version_count::bigint as version_count) from documents_csv`,
      pages: "select * replace (page::integer as page) from pages_csv",
    }),
  ),
  schema: "db",
  host: local("./out", { versioned: true }),
  output: "../sdb.generated.ts",
} satisfies Config;
