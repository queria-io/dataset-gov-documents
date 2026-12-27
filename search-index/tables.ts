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
export const optional = (...columns: string[]) =>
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

// 資料の URL に使う id から、作り直すたびに変わる first_page_id を引く
const DOCUMENT_IDS = `select left(sha256, 16) as id, first_page_id from (${NUMBERED_DOCUMENTS})`;

// 索引のページの id と、page_id の対応
const NUMBERED = `
  with numbered as (
    select (d.first_page_id + p.page - 1)::integer as id, p.page_id
    from (${NUMBERED_DOCUMENTS}) d join pages p using (sha256)
  )`;

// 全部を 1 つの表にすると、ページが増えたときに、作るときのメモリと 1 ファイルの大きさの上限を超える。
// ページは id、2 文字の組は文字コードで同じ大きさに分け、表を 1 つずつ作る。読む側も同じ式で表を選ぶ
const PAGE_PARTS = 4;
const POSTING_PARTS = 8;

const pagesOf = (part: number) => `${NUMBERED}
  select n.id, coalesce(p.text, '') as text, coalesce(p.transcription, '') as transcription,
    coalesce(s.statistics, '[]') as statistics, coalesce(l.laws, '[]') as laws
  from numbered n join pages p using (page_id) left join (
    select page_id, to_json(list({
        'dataset': dataset, 'schema_name': schema_name, 'statistic': statistic, 'is_source': is_source
      } order by is_source desc, dataset, schema_name))::varchar as statistics
    from page_statistics group by page_id
  ) s using (page_id) left join (
    select page_id, to_json(list({'law_id': law_id, 'law_title': law_title} order by law_id))::varchar as laws
    from page_laws group by page_id
  ) l using (page_id)
  where n.id % ${PAGE_PARTS} = ${part}`;

// 2 文字の組ごとに、その組があるページを並べる。
// 1 件は、前のページの id との差（36 進）と、ページの中の回数（A は 1 回、Z は 26 回以上）
// 変換と正規表現は遅いので、異なる組だけに当てる
const postingsOf = (part: number) => `${NUMBERED},
  terms as (
    select gram, ${folded("gram")} as term from (select distinct gram from page_bigrams)
    where regexp_full_match(gram, '[\\p{L}\\p{N}]{2}')
  ),
  counted as (
    select t.term, n.id, sum(b.tf) as tf
    from page_bigrams b join terms t using (gram) join numbered n using (page_id)
    where (unicode(t.term) + unicode(substr(t.term, 2))) % ${POSTING_PARTS} = ${part} group by all
  ),
  deltas as (
    select term, id, tf, id - coalesce(lag(id) over (partition by term order by id), 0) as delta from counted
  )
  select term, count(*)::integer as page_count,
    string_agg(lower(to_base(delta, 36)) || chr(64 + least(tf, 26)::integer), '' order by id) as pages
  from deltas group by term`;

// 資料が挙げている統計・法律・国の事業。page は最初に出てくるページで、シートが挙げているだけの事業では 0
const LINKED = `
  with linked as (
    select p.sha256, 'datasets/' || s.dataset || '/' || s.schema_name as target,
      max_by(s.statistic, length(s.statistic)) as name,
      count(*)::integer as page_count, min(p.page)::integer as page, bool_or(s.is_source) as is_source
    from page_statistics s join pages p using (page_id) group by all
    union all
    select p.sha256, 'laws/' || l.law_id, l.law_title, count(*)::integer, min(p.page)::integer, false
    from page_laws l join pages p using (page_id) group by all
    union all
    select sha256, 'budget-projects/' || project_id, project_name, mention_page_count,
      coalesce(first_mention_page, 0)::integer, is_listed
    from document_budget_projects
  )`;
/** 1 つの資料に載せる、種類ごとの件数。多い白書でも、出てくる法律は 200 に届かない */
const LINKS = 200;
/** 1 つの統計・法律・事業に載せる、新しい順の資料の件数 */
const LINKED_DOCUMENTS = 10;

const DOCUMENT_LINKS = `${LINKED},
  ranked as (
    select *, split_part(target, '/', 1) as kind,
      row_number() over (partition by sha256, split_part(target, '/', 1) order by is_source desc, page_count desc, target) as nth
    from linked
  )
  select d.first_page_id, r.kind, count(*)::integer as total,
    to_json(list({
      'target': target, 'name': name, 'page_count': r.page_count, 'page': page, 'is_source': is_source
    } order by nth) filter (nth <= ${LINKS}))::varchar as links
  from ranked r join (${NUMBERED_DOCUMENTS}) d using (sha256) group by all`;

const LINK_DOCUMENTS = `${LINKED},
  ranked as (
    select l.*, d.* exclude (sha256, page_count),
      row_number() over (partition by l.target order by d.first_page_id) as nth
    from linked l join (${NUMBERED_DOCUMENTS}) d using (sha256)
  )
  select target, count(*)::integer as total,
    to_json(list({
      'sha256': sha256, 'kind': kind, 'publisher': publisher, 'title': coalesce(title, ''),
      'series': coalesce(series, ''), 'issue': coalesce(issue, ''),
      'document_date': coalesce(document_date::varchar, ''), 'document_year': coalesce(document_year, 0),
      'page_count': page_count, 'page': page, 'is_source': is_source
    } order by nth) filter (nth <= ${LINKED_DOCUMENTS}))::varchar as documents
  from ranked group by target`;

export const parts = <T>(name: string, count: number, valueOf: (part: number) => T): Record<string, T> =>
  Object.fromEntries(Array.from({ length: count }, (_, part) => [`${name}_${part}`, valueOf(part)]));

type Snapshot = Awaited<ReturnType<SourcePlugin["snapshot"]>>;
const withEach = async (
  input: Snapshot,
  change: (name: string, table: Snapshot["tables"][string]) => Promise<Snapshot["tables"][string]>,
): Promise<Snapshot> => ({
  ...input,
  tables: Object.fromEntries(
    await Array.fromAsync(Object.entries(input.tables), async ([name, table]) => [name, await change(name, table)]),
  ),
});

/** 元の表を手元に写す。分けた表を作るたびに、公開の URL から読み直さないため */
export const copied = (source: SourcePlugin): SourcePlugin => ({
  snapshot: async (context) =>
    withEach(await source.snapshot(context), async (name, table) => {
      await context.db.run(`create temp table "copy_${name}" as select * from ${table.relation}`);
      return { ...table, relation: `temp."copy_${name}"` };
    }),
});

/** 並びが結果に影響するところは SQL で order by を付けているので、4 スレッドで作らせる */
export const parallel = (source: SourcePlugin): SourcePlugin => ({
  snapshot: async (context) =>
    withEach(await source.snapshot(context), async (_, table) => ({ ...table, stored: true })),
});

export const withTables = (source: SourcePlugin) =>
  parallel(views(copied(source), {
    search_documents: DOCUMENTS,
    search_document_files: DOCUMENT_FILES,
    search_document_ids: DOCUMENT_IDS,
    search_document_links: DOCUMENT_LINKS,
    search_link_documents: LINK_DOCUMENTS,
    ...parts("search_pages", PAGE_PARTS, pagesOf),
    ...parts("search_postings", POSTING_PARTS, postingsOf),
  }));

export const config = {
  schema: "search",
  indexes: {
    search_documents: { all: all({ order: ["first_page_id"] }) },
    search_document_files: { byId: exact("first_page_id") },
    search_document_ids: { byId: exact("id") },
    search_document_links: { byId: exact("first_page_id") },
    search_link_documents: { byTarget: exact("target") },
    ...parts("search_pages", PAGE_PARTS, () => ({ byId: exact("id") })),
    ...parts("search_postings", POSTING_PARTS, () => ({ byTerm: exact("term") })),
  },
  // 「する」のような語は、130 万ページで 1 件が数 MB になる
  limits: { maxReadBytes: 8 * 1024 * 1024, buildMemoryBytes: 8 * 1024 ** 3 },
} satisfies Partial<Config>;
