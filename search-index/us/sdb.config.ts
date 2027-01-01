// 米国 CRS のレポートの検索の索引を、公開中の us_crs から作って R2 の us/ に置く設定
import { r2 } from "static-db-builder/host/r2";
import type { Config } from "static-db-builder/config";
import { fdl } from "static-db-builder/source/fdl";

import { config, withTables } from "./tables.ts";

export default {
  ...config,
  source: withTables(
    fdl("https://data.queria.io/datasets/queria/us_crs/", {
      schema: "reports",
      version: process.env.SDB_FDL_VERSION,
    }),
  ),
  output: "./sdb.generated.ts",
  host: r2({
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID ?? "",
    bucket: process.env.R2_INDEX_BUCKET ?? "gov-documents-index-stg",
    prefix: "us/",
  }),
} satisfies Config;
