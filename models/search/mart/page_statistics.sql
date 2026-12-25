{# ページに名前が出てくる統計と、その統計を収録しているスキーマの対応。1 行が 1 ページ × 1 スキーマ。
   統計の名前は、各データセットの説明にあるスキーマの題名と、テーブルのトピックから取る #}

{%- set datasets = ['e_stat', 'cao', 'meti', 'mlit', 'mhlw', 'soumu'] %}

WITH titles AS (
    {%- for name in datasets %}
    SELECT '{{ name }}' AS dataset, schema_name, regexp_replace(title, '[（(].*$', '') AS name, 1 AS priority
    FROM {{ name }}._tabledoc.descriptions
    WHERE schema_name <> '' AND table_name = '' AND column_name = '' AND language = 'ja'
    UNION ALL
    -- 1 つのスキーマに複数の統計があるとき（建設総合統計と建設工事受注動態統計調査など）の名前
    SELECT DISTINCT '{{ name }}', schema_name, topic, 2
    FROM {{ name }}._tabledoc.topics
    WHERE table_name <> '' AND column_name = '' AND language = 'ja' AND length(topic) >= 6
    {{- '\n    UNION ALL' if not loop.last }}
    {%- endfor %}
),

names AS (
    SELECT dataset, schema_name, regexp_replace(translate(name, '０１２３４５６７８９', '0123456789'), '^経済産業省|[‐-].*$', '', 'g') AS name, priority
    FROM titles
    WHERE NOT starts_with(schema_name, '_')
        AND regexp_matches(name, '(調査|統計|推計|センサス|指数|.デフレーター|GDP速報|経済計算|決算状況調)$')
),

-- 「労働力調査」のほかに、「商業動態統計」「人口動態統計」のような書き方でも探す
all_spellings AS (
    SELECT dataset, schema_name, name, priority FROM names
    UNION
    SELECT dataset, schema_name, regexp_replace(name, '統計調査$', '統計'), priority FROM names
    UNION
    SELECT dataset, schema_name, regexp_replace(name, '動態調査$', '動態統計'), priority FROM names
),

-- 同じ名前が 1 つのデータセットの複数のスキーマにあるときは、題名に持つスキーマを使う
spellings AS (
    SELECT DISTINCT ON (dataset, name) dataset, schema_name, name
    FROM all_spellings
    ORDER BY dataset, name, priority, schema_name
),

texts AS (
    SELECT page_id, regexp_replace(text, '\s+', '', 'g') AS text
    FROM {{ ref('pages') }}
),

-- 名前が出てくるたびに、その直前の 80 文字までを取り出す
occurrences AS (
    SELECT
        t.page_id,
        s.dataset,
        s.schema_name,
        s.name,
        unnest(list_transform(string_split(t.text, s.name)[:-2], lambda part: right(part, 80))) AS before
    FROM texts AS t
    JOIN spellings AS s ON contains(t.text, s.name)
),

-- 「薬事工業生産動態統計」の「生産動態統計」のような、長い名前の一部は除く。「総務省」「令和2年」などの直後は残す
mentions AS (
    SELECT * EXCLUDE (before), regexp_matches(before, '(資料|出典|出所)[^。]*$') AS is_source
    FROM occurrences
    WHERE regexp_matches(before, '(^|[^一-龠ァ-ヶー]|[省庁局府年度室会行])$')
)

SELECT
    page_id,
    dataset,
    schema_name,
    max_by(name, length(name)) AS statistic,
    bool_or(is_source) AS is_source
FROM mentions
GROUP BY page_id, dataset, schema_name
ORDER BY dataset, schema_name, page_id
