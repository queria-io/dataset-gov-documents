// 資料の検索の索引を、公開中の gov_documents から作って R2 に置く設定
import { r2 } from "static-db-builder/host/r2";
import type { Config } from "static-db-builder/config";

import { dataset } from "./dataset.ts";
import { config, withTables } from "./tables.ts";

export default {
  ...config,
  source: withTables(
    dataset("https://data.queria.io/datasets/queria/gov_documents/", process.env.SDB_FDL_VERSION),
  ),
  output: "./sdb.generated.ts",
  host: r2({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    bucket: process.env.R2_INDEX_BUCKET ?? "gov-documents-index-stg",
  }),
} satisfies Config;
