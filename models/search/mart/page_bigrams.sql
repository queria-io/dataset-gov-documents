{{ config(
    pre_hook="SET preserve_insertion_order = false",
    post_hook="RESET preserve_insertion_order"
) }}

{# 全文検索用の索引。ページの本文を空白・改行を除いて 2 文字ずつ区切り、ページごとの出現回数（tf）を数える。
   BM25 などの順位付けは検索する側で tf と pages.chars から計算する。
   ページは pages の page_id で指す（sha256 を繰り返し持つと大きくなるため） #}

WITH chars AS (
    SELECT page_id, regexp_replace(text, '\s+', '', 'g') AS t
    FROM {{ ref('pages') }}
),

-- 出現回数はページの中で数える。全ページの組をまとめて GROUP BY すると、ページが増えたときに
-- 集計の表がメモリに収まらなくなる。並べ替えは一時ファイルに書けるので、ページが増えても動く
grams AS (
    SELECT
        page_id,
        unnest(map_entries(list_histogram(
            list_transform(range(1, length(t)), lambda i: substr(t, i, 2))
        ))) AS entry
    FROM chars
)

SELECT
    page_id,
    entry.key AS gram,
    entry.value::INTEGER AS tf
FROM grams
ORDER BY gram, page_id
