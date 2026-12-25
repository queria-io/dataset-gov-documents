// 検索の索引に入れる表。gov_documents の公開中の表から作る。
// documents は、順位付けと絞り込みに使う列だけを全件 1 ファイルで読む。
// 表示に使う URL やハッシュは圧縮が効かないので document_files に分け、postings・pages と同じくキーで 1 件ずつ読む
import type { SourcePlugin } from "static-db-builder/build";
import type { Config } from "static-db-builder/config";
import { all } from "static-db-builder/engine/parquet";
import { exact } from "static-db-builder/engine/sstable";
import { views } from "static-db-builder/source/views";

const chars = (from: number) => String.fromCharCode(...Array.from({ length: 94 }, (_, i) => from + i));
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** 全角の英数字と記号を半角の小文字にする。検索語にも同じ変換をする */
const folded = (column: string) =>
  `lower(translate(${column}, ${literal(chars(0xff01))}, ${literal(chars(0x21))}))`;

/** 値の無い列は空の文字列にする。NULL の有無で索引の形が変わり、読む側と合わなくなるのを防ぐ */
const optional = (...columns: string[]) =>
  columns.map((column) => `coalesce(d.${column}::varchar, '') as ${column}`).join(", ");

// 新しい資料から順にページへ通し番号を振る。ページの id = 資料の first_page_id + ページ番号 - 1
const NUMBERED_DOCUMENTS = `
  with counted as (select sha256, max(page)::integer as page_count from pages group by sha256),
  distinct_documents as (
    select * from documents
    qualify row_number() over (partition by sha256 order by kind = 'plans', dataset, url) = 1
  )
  select
    (1 + coalesce(sum(c.page_count) over (
      order by d.document_year desc nulls last, d.document_date desc nulls last, d.sha256
      rows between unbounded preceding and 1 preceding
    ), 0))::integer as first_page_id,
    c.page_count, d.*
  from distinct_documents d join counted c using (sha256)`;

const DOCUMENTS = `
  select d.first_page_id, d.page_count, d.kind, coalesce(d.document_year, 0)::integer as document_year,
    ${optional("title", "publisher", "series", "issue")}
  from (${NUMBERED_DOCUMENTS}) d`;

// 移転した文書は、取得した URL（移転先）で開く
const DOCUMENT_FILES = `
  select d.first_page_id, d.dataset, d.sha256, coalesce(d.fetched_url, d.url) as url,
    ${optional("document_date", "publisher_legal_entity_number", "listing_url", "asset_sha256")}
  from (${NUMBERED_DOCUMENTS}) d`;

// 索引のページの id と、page_id の対応
const NUMBERED = `
  with numbered as (
    select (d.first_page_id + p.page - 1)::integer as id, p.page_id
    from (${NUMBERED_DOCUMENTS}) d join pages p using (sha256)
  )`;

const PAGES = `${NUMBERED}
  select n.id, coalesce(p.text, '') as text, coalesce(p.transcription, '') as transcription,
    coalesce(s.statistics, '[]') as statistics
  from numbered n join pages p using (page_id) left join (
    select page_id, to_json(list({
        'dataset': dataset, 'schema_name': schema_name, 'statistic': statistic, 'is_source': is_source
      } order by is_source desc, dataset, schema_name))::varchar as statistics
    from page_statistics group by page_id
  ) s using (page_id)`;

// 2 文字の組ごとに、その組があるページを並べる。
// 1 件は、前のページの id との差（36 進）と、ページの中の回数（A は 1 回、Z は 26 回以上）
const POSTINGS = `${NUMBERED},
  counted as (
    select ${folded("b.gram")} as term, n.id, sum(b.tf) as tf
    from page_bigrams b join numbered n using (page_id)
    where regexp_full_match(b.gram, '[\\p{L}\\p{N}]{2}') group by all
  ),
  deltas as (
    select term, id, tf, id - coalesce(lag(id) over (partition by term order by id), 0) as delta from counted
  )
  select term, count(*)::integer as page_count,
    string_agg(lower(to_base(delta, 36)) || chr(64 + least(tf, 26)::integer), '' order by id) as pages
  from deltas group by term`;

export const withTables = (source: SourcePlugin) =>
  views(source, {
    search_documents: DOCUMENTS,
    search_document_files: DOCUMENT_FILES,
    search_pages: PAGES,
    search_postings: POSTINGS,
  });

export const config = {
  schema: "search",
  indexes: {
    search_documents: { all: all({ order: ["first_page_id"] }) },
    search_document_files: { byId: exact("first_page_id") },
    search_pages: { byId: exact("id") },
    search_postings: { byTerm: exact("term") },
  },
  // 「する」のような語は、130 万ページで 1 件が数 MB になる
  limits: { maxReadBytes: 8 * 1024 * 1024, buildMemoryBytes: 8 * 1024 ** 3 },
} satisfies Partial<Config>;
