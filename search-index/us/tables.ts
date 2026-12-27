// 米国議会調査局 (CRS) のレポートの検索の索引に入れる表。us_crs の公開中の表から作る。
// 表の名前とページの並びの書き方は ../tables.ts と同じで、語の分け方 (words.ts) だけが違う
import type { SourcePlugin } from "static-db-builder/build";
import type { Config } from "static-db-builder/config";
import { all } from "static-db-builder/engine/parquet";
import { exact } from "static-db-builder/engine/sstable";
import { views } from "static-db-builder/source/views";

import { copied, optional, parallel, parts } from "../tables.ts";
import { PLURALS, STOP_WORDS } from "./words.ts";

const PAGE_PARTS = 4;
const POSTING_PARTS = 8;

// 新しいレポートから順にページへ通し番号を振る。ページの id = レポートの first_page_id + ページ番号 - 1
const NUMBERED_DOCUMENTS = `
  with counted as (select report_number, max(page)::integer as pages from pages group by report_number)
  select
    (1 + coalesce(sum(c.pages) over (
      order by d.latest_published_date desc, d.report_number rows between unbounded preceding and 1 preceding
    ), 0))::integer as first_page_id,
    c.pages, d.*
  from documents d join counted c using (report_number)`;

const DOCUMENTS = `
  select d.first_page_id, d.pages as page_count, coalesce(d.type_id, '') as kind,
    coalesce(year(d.latest_published_date), 0)::integer as document_year, trim(coalesce(d.title, '')) as title,
    'Congressional Research Service' as publisher, '' as series, d.report_number as issue
  from (${NUMBERED_DOCUMENTS}) d`;

const DOCUMENT_FILES = `
  select d.first_page_id, d.report_number as document_id, coalesce(d.file_url, '') as url, d.latest_published_date::varchar as document_date,
    d.first_published_date::varchar as first_published_date, d.version_count::integer as version_count,
    coalesce(d.page_url, '') as listing_url, to_json(d.topics)::varchar as topics,
    ${optional("summary", "file_format", "asset_sha256")}
  from (${NUMBERED_DOCUMENTS}) d`;

const DOCUMENT_IDS = `select report_number as id, first_page_id from (${NUMBERED_DOCUMENTS})`;

const NUMBERED = `
  with numbered as (
    select (d.first_page_id + p.page - 1)::integer as id, p.*
    from (${NUMBERED_DOCUMENTS}) d join pages p using (report_number)
  )`;

const pagesOf = (part: number) => `${NUMBERED}
  select id, coalesce(text, '') as text, coalesce(transcription, '') as transcription,
    '[]' as statistics, '[]' as laws
  from numbered where id % ${PAGE_PARTS} = ${part}`;

// words.ts の wordsOf と同じ規則。語尾の規則は、異なる語だけに当てる
const WORDS = `
  select report_number, page, word, count(*)::integer as tf from (
    select report_number, page, unnest(regexp_extract_all(
      regexp_replace(lower(strip_accents(text)), '\\b([a-z])\\.([a-z])\\.', '\\1\\2 ', 'g'), '[a-z0-9]{2,}')) as word
    from pages
  ) where word not in (${STOP_WORDS.map((word) => `'${word}'`).join(", ")}) group by all`;

const STEM = `case ${PLURALS.map(
  ([pattern, stem]) =>
    `when regexp_matches(word, '${pattern}') then regexp_replace(word, '${pattern}', '${stem.replace("$", "\\")}')`,
).join(" ")} else word end`;

// 1 件は、前のページの id との差 (36 進) と、ページの中の回数 (A は 1 回、Z は 26 回以上)
const postingsOf = (part: number) => `
  with terms as (select word, ${STEM} as term from (select distinct word from page_words)),
  kept as (
    select * from terms where list_sum(list_transform(string_split(term, ''), lambda c: unicode(c))) % ${POSTING_PARTS} = ${part}
  ),
  counted as (
    select k.term, (d.first_page_id + w.page - 1)::integer as id, sum(w.tf) as tf
    from page_words w join kept k using (word) join (${NUMBERED_DOCUMENTS}) d using (report_number) group by all
  ),
  deltas as (
    select term, id, tf, id - coalesce(lag(id) over (partition by term order by id), 0) as delta from counted
  )
  select term, count(*)::integer as page_count,
    string_agg(lower(to_base(delta, 36)) || chr(64 + least(tf, 26)::integer), '' order by id) as pages
  from deltas group by term`;

export const withTables = (source: SourcePlugin) =>
  parallel(
    views(copied(views(source, { page_words: WORDS })), {
      search_documents: DOCUMENTS,
      search_document_files: DOCUMENT_FILES,
      search_document_ids: DOCUMENT_IDS,
      ...parts("search_pages", PAGE_PARTS, pagesOf),
      ...parts("search_postings", POSTING_PARTS, postingsOf),
    }),
  );

export const config = {
  schema: "reports",
  indexes: {
    search_documents: { all: all({ order: ["first_page_id"] }) },
    search_document_files: { byId: exact("first_page_id") },
    search_document_ids: { byId: exact("id") },
    ...parts("search_pages", PAGE_PARTS, () => ({ byId: exact("id") })),
    ...parts("search_postings", POSTING_PARTS, () => ({ byTerm: exact("term") })),
  },
  limits: { maxReadBytes: 8 * 1024 * 1024, buildMemoryBytes: 8 * 1024 ** 3 },
} satisfies Partial<Config>;
