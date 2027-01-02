# 府省の文書の全文検索

府省のデータセットが持つ文書（PDF）のページを 1 つにまとめ、2 文字ずつ区切った索引で全文検索できるようにした Queria のデータセット（`queria/gov_documents`）です。

## 収録している文書

| データセット | 種類（`kind`） | 内容 |
| --- | --- | --- |
| `mlit`・`mhlw`・`mext`・`cao`・`maff`・`cas`・`env`・`soumu`・`fsa`・`digital_agency` | `white_paper` | 2021 年からの白書と年次報告 |
| `mlit`・`mhlw`・`cas`・`digital_agency` | `council_material` | 審議会などの会議で府省が出した資料。企業・団体・有識者が出した資料は含まない |
| `mlit`・`mhlw`・`mext`・`cao`・`maff`・`cas`・`env`・`soumu`・`meti` | `plans` | 行政事業レビューのシートが「関係する計画・通知等」に挙げる、その府省のサイトの PDF |

ページの本文の取り出し（文字化けの修正を含む）は、元の府省のデータセットで行っています。このデータセットはそれをまとめて索引を作るだけで、文書を取得しません。

## テーブル

| テーブル | 内容 |
| --- | --- |
| `search.documents` | 1 行が 1 つのデータセットの 1 つの URL。府省・種類・白書か会議の名前・年・題名・sha256・ページ数 |
| `search.pages` | 1 行が 1 ページ。本文・文字数・PDF の該当ページの URL |
| `search.page_bigrams` | 1 行が 1 ページ × 2 文字の組。出現回数を持ち、全文検索の索引に使う |
| `search.page_statistics` | 1 行が 1 ページ × 1 スキーマ。ページに名前が出てくる統計と、その統計を収録しているデータセットのスキーマ |
| `search.page_laws` | 1 行が 1 ページ × 1 つの法律。ページに名前か略称が出てくる法律と、e-Gov 法令検索の法令 ID |
| `search.document_budget_projects` | 1 行が 1 つの PDF × 1 つの予算事業。行政事業レビューのシートが挙げている文書と、事業の名前が本文に出てくる文書 |

法律は `queria/e_gov` の `laws.laws` と `law_id` で、予算事業は `queria/rssystem` の `review.projects` と `review_year`・`project_id` で結合できます。

## 使い方

「医療的ケア児」を含むページを、BM25 の順に並べる:

```sql
WITH q AS (
    SELECT DISTINCT substr(w, i, 2) AS gram
    FROM (SELECT '医療的ケア児' AS w), range(1, length(w)) AS r(i)
),
hits AS (SELECT b.* FROM gov_documents.search.page_bigrams AS b JOIN q USING (gram)),
df AS (SELECT gram, count(*) AS df FROM hits GROUP BY gram),
stats AS (SELECT count(*) AS n, avg(chars) AS avgdl FROM gov_documents.search.pages)
SELECT d.publisher, d.title, p.page, p.page_url,
    sum(ln(1 + (s.n - df.df + 0.5) / (df.df + 0.5)) * h.tf * 2.2
        / (h.tf + 1.2 * (0.25 + 0.75 * p.chars / s.avgdl))) AS score
FROM hits AS h
JOIN df USING (gram)
JOIN gov_documents.search.pages AS p USING (page_id)
JOIN (SELECT DISTINCT ON (sha256) * FROM gov_documents.search.documents ORDER BY sha256, dataset, kind, url) AS d USING (sha256)
CROSS JOIN stats AS s
GROUP BY ALL
HAVING count(*) = (SELECT count(*) FROM q)
ORDER BY score DESC
LIMIT 5;
```

労働力調査を出典に挙げている白書のページを、新しい順に並べる:

```sql
SELECT d.publisher, d.series, d.issue, d.title, p.page, p.page_url
FROM gov_documents.search.page_statistics AS s
JOIN gov_documents.search.pages AS p USING (page_id)
JOIN gov_documents.search.documents AS d USING (sha256)
WHERE s.dataset = 'e_stat' AND s.schema_name = 'labor' AND s.is_source AND d.kind = 'white_paper'
ORDER BY d.document_year DESC, d.series, p.page
LIMIT 20;
```

## 検索の索引（`search-index/`）

ウェブの画面から DuckDB を使わずに検索するための索引を、公開中のテーブルから [static-db-builder](https://github.com/queria-io/static-db-builder) で作ります。Sync の後に `.github/workflows/index.yml` が作り直し、R2 に置きます。

日本と米国の検索索引は、SDB の `source/fdl` でデータセットごとにコミットを確定し、その Iceberg カタログを読みます。特定の版を使って個別に作るときは、対象データセットのバージョンまたはコミット ID を `SDB_FDL_VERSION` に指定します。

SDB の更新で索引の形式が変わるときは、先に新しい索引を公開し、日米の両方が読めることを確認してからウェブ側の生成コードを切り替えます。移行中は旧索引も残してください。

| 索引 | 内容 |
| --- | --- |
| `search_documents` | 資料の一覧。同じ PDF は 1 件にし、新しい順にページへ通し番号を振る（`first_page_id`） |
| `search_document_ids` | 資料の ID（`sha256` の先頭 16 文字）から `first_page_id` を引く表。`first_page_id` は作り直すたびに変わるので、資料を URL で指すときは ID を使う |
| `search_document_links` | 資料に出てくる統計・法律・予算事業。種類（`kind`）ごとに 1 行で、多く出てくる順に 200 件まで持つ |
| `search_link_documents` | 統計・法律・予算事業（`target` が `datasets/e_stat/labor`・`laws/<法令 ID>`・`budget-projects/<予算事業 ID>`）から、出てくる資料を引く表。新しい順に 10 件まで持つ |
| `search_postings_0`〜`7` | 2 文字の組ごとに、その組があるページを並べたもの。1 件は前のページとの番号の差（36 進）と、ページの中の回数（`A` が 1 回、`Z` は 26 回以上） |
| `search_pages_0`〜`3` | ページの本文、文字の読み方（`pdf`・`ocr`）、ページに出てくる統計と法律 |

検索する側は、語を 2 文字ずつに分けて `search_postings` を引き、すべての組があるページを選んで、`search_pages` の本文に語があるかを確かめます。表の番号は、2 文字の組では 2 文字の文字コードの和を 8 で割った余り、ページでは id を 4 で割った余りです。ページが増えても、作るときのメモリと 1 ファイルの大きさが上限に収まるように分けています。読む側のコードは `search-index/sdb.generated.ts` を写して使います。

```bash
cd search-index
pnpm install
pnpm test    # 小さな索引を作り、引いた結果を確かめる
```

### 米国 CRS のレポートの索引（`search-index/us/`）

公開データセット `queria/us_crs`（米国議会調査局のレポート）から、英語用の索引を同じ workflow で作り、R2 の `us/` の下に置きます。表の名前、ページの番号の振り方、`search_postings` の書き方は上の索引と同じで、違いは次のとおりです。

- 2 文字の組でなく英単語で引きます。小文字にし、アクセント記号と複数形の語尾を外します。1 文字の語と `the`・`of` などは入れません。検索する側は `search-index/us/words.ts` の `wordsOf` で検索語を同じ語にし、`matchesOf` で本文の中の位置を求めます
- `search_postings` の表の番号は、語の全部の文字コードの和を 8 で割った余りです
- `search_document_ids` の `id` と `search_document_files` の `document_id` は、レポート番号（`R48642` など）です
- 統計・法律・予算事業とのつながりはありません

## 出典と利用条件

- 各文書は、国土交通省・厚生労働省・文部科学省・内閣府・農林水産省・内閣官房・環境省・総務省・経済産業省・金融庁のウェブサイトのコンテンツです。各府省のウェブサイトの利用規約（公共データ利用規約 第1.0版 などの政府標準利用規約）に従います。使うときは、文書ごとに出典と加工したことを書いてください
- 図表には府省以外の著作物が含まれることがあります。このデータセットは本文の文字だけを持ちます。白書と会議の資料の PDF の原本は、各府省のデータセットのアセットにあります（`search.documents` の `dataset` と `asset_sha256`）

## ビルド

```bash
git clone https://github.com/queria-io/dataset-shared.git shared  # 初回のみ。更新は git -C shared pull
uv sync
bash scripts/build.sh
```

dbt build が、`queria/mlit`・`queria/mhlw`・`queria/mext`・`queria/cao`・`queria/maff`・`queria/cas`・`queria/env`・`queria/soumu`・`queria/meti`・`queria/fsa`・`queria/digital_agency`・`queria/e_stat`・`queria/e_gov`・`queria/rssystem` の公開データを読んでテーブルを作り直します。GitHub Actions の Sync は main への push と毎日 11:00 JST に動きます。

`search.page_statistics` は、共通ビルドが `FDL_INPUT_MANIFESTS` に用意した各データセットの固定目録から、日本語のスキーマ名とトピックを取得します。既定の言語が日本語以外の場合は日本語訳を使います。固定目録を指定した場合、ファイルが欠けているとビルドは停止します。

府省の文書を読むときは、各データセットの公開カタログ `metadata.db` を手元に写し、読み取り専用で開きます。ビルドの途中で元のデータセットが更新されても、始めたときのバージョンを読みます。参照先の設定は `uv run python -m unittest discover -s tests` で確認できます。

## ライセンス

このリポジトリのコードのライセンスは [MIT](LICENSE.md) です。データには適用されません。データの利用条件は、出典の説明を確認してください。

## 上流データの更新

共通ビルドは `datapackage.json` の `dependencies` から公開バージョンを選び、
検証したカタログを `UPSTREAM_CATALOGS` に用意します。
府省別の統計名も同じコミットの目録（`FDL_INPUT_MANIFESTS`）から読み取ります。
上流を追加するときは接続設定と依存宣言を一緒に更新してください。
外部入力を増やす場合は `scripts/inputs.json` の判定対象も見直してください。
