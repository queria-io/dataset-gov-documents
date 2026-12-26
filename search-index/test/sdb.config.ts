// テスト用の小さな索引。test/fixture/ の CSV から、公開中の表と同じ形の表と索引を作る (pnpm test)
import type { Config } from "static-db-builder/config";
import { local } from "static-db-builder/host/local";
import { csv } from "static-db-builder/source/csv";
import { views } from "static-db-builder/source/views";

import { config, withTables } from "../tables.ts";

const source = views(
  csv({
    documents_csv: "fixture/documents.csv",
    pages_csv: "fixture/pages.csv",
    page_statistics_csv: "fixture/page_statistics.csv",
    page_laws_csv: "fixture/page_laws.csv",
    document_budget_projects_csv: "fixture/document_budget_projects.csv",
  }),
  {
    // CSV の列はすべて文字列なので、型を付け直す
    documents: `select * replace (document_date::date as document_date, document_year::integer as document_year) from documents_csv`,
    pages: "select * replace (page_id::integer as page_id, page::integer as page) from pages_csv",
    page_statistics: `select * replace (page_id::integer as page_id, is_source::boolean as is_source) from page_statistics_csv`,
    page_laws: "select * replace (page_id::integer as page_id) from page_laws_csv",
    document_budget_projects: `
      select * replace (is_listed::boolean as is_listed, mention_page_count::integer as mention_page_count,
        first_mention_page::integer as first_mention_page) from document_budget_projects_csv`,
    // 本番の page_bigrams と同じ区切り方
    page_bigrams: `
      select page_id::integer as page_id, gram, count(*)::integer as tf from (
        select page_id, unnest(list_transform(range(1, length(text)), lambda i: substr(text, i, 2))) as gram
        from pages_csv
      ) group by all`,
  },
);

export default {
  ...config,
  source: withTables(source),
  schema: "db",
  host: local("./out", { versioned: true }),
  output: "../sdb.generated.ts",
} satisfies Config;
