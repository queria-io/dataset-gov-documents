{# 文書のページ。同じ中身の PDF（sha256 が同じ）が複数のデータセットにあっても 1 回だけ持つ #}

{%- set sources = [
    ('white_papers', ['mlit', 'mhlw', 'mext', 'cao', 'maff', 'cas', 'env', 'soumu', 'fsa', 'digital_agency']),
    ('councils', ['mlit', 'mhlw', 'cas', 'digital_agency']),
    ('plans', ['mlit', 'mhlw', 'mext', 'cao', 'maff', 'cas', 'env', 'soumu', 'meti']),
] %}

WITH all_pages AS (
    {%- for schema, names in sources %}
    {%- set outer = loop %}
    {%- for name in names %}
    SELECT
        sha256,
        page,
        page_label,
        text,
        {{ "'pdf'" if schema == 'plans' else 'transcription' }} AS transcription,
        {{ outer.index }} AS priority
    FROM {{ name }}.{{ schema }}.pages
    {{- '\n    UNION ALL' if not (loop.last and outer.last) }}
    {%- endfor %}
    {%- endfor %}
),

first_url AS (
    -- 移転した文書は、シートの URL ではなく取得した URL（移転先）でページを開く
    SELECT sha256, min(fetched_url) AS url
    FROM {{ ref('documents') }}
    GROUP BY sha256
)

SELECT
    -- page_bigrams が sha256 の代わりに持つ番号。sha256 とページの順に 1 から振る
    dense_rank() OVER (ORDER BY p.sha256, p.page)::INTEGER AS page_id,
    p.sha256,
    p.page,
    p.page_label,
    p.text,
    p.transcription,
    length(regexp_replace(p.text, '\s+', '', 'g'))::INTEGER AS chars,
    u.url || '#page=' || p.page AS page_url
FROM all_pages AS p
JOIN first_url AS u USING (sha256)
-- 白書と会議の資料は、文字の無いページを文字認識で読んでいるので、計画の本文より先に使う
QUALIFY row_number() OVER (PARTITION BY p.sha256, p.page ORDER BY p.priority) = 1
ORDER BY p.sha256, p.page
