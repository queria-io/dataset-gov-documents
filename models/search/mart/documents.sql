{# 府省のデータセットの文書の一覧。1 行が 1 つのデータセットの 1 つの URL。
   同じ URL が複数の種類で載っているときは、白書・会議の資料・計画の順に 1 つを使う #}

{%- set white_papers = ['mlit', 'mhlw', 'mext', 'cao', 'maff', 'cas', 'env', 'soumu', 'fsa', 'digital_agency'] %}
{%- set councils = ['mlit', 'mhlw', 'cas', 'digital_agency'] %}
{#- (データセット, 府省, 法人番号) -#}
{%- set publishers = [
    ('mlit', '国土交通省', '2000012100001'),
    ('mhlw', '厚生労働省', '6000012070001'),
    ('mext', '文部科学省', '7000012060001'),
    ('cao', '内閣府', '2000012010019'),
    ('maff', '農林水産省', '5000012080001'),
    ('cas', '内閣官房', '3000012010001'),
    ('env', '環境省', '1000012110001'),
    ('soumu', '総務省', '2000012020001'),
    ('meti', '経済産業省', '4000012090001'),
    ('fsa', '金融庁', '6000012010023'),
    ('digital_agency', 'デジタル庁', '8000012010038'),
] %}

{#- (データセット, URL の列, 取得した URL の列, 取得日時の列)。取得した URL の列が none のデータセットはシートの URL から取得している -#}
{%- set plans = [
    ('mlit', 'source_url', none, 'retrieved_at'),
    ('mhlw', 'source_url', none, 'retrieved_at'),
    ('mext', 'source_url', none, 'retrieved_at'),
    ('cao', 'source_url', none, 'retrieved_at'),
    ('maff', 'source_url', none, 'retrieved_at'),
    ('cas', 'url', 'fetched_url', 'fetched_at'),
    ('env', 'url', none, 'fetched_at'),
    ('soumu', 'source_url', none, 'retrieved_at'),
    ('meti', 'source_url', 'fetched_url', 'retrieved_at'),
] %}

WITH publishers (dataset, publisher, publisher_legal_entity_number) AS (
    VALUES
    {%- for row in publishers %}
    ('{{ row[0] }}', '{{ row[1] }}', '{{ row[2] }}'){{ ',' if not loop.last }}
    {%- endfor %}
),

listed AS (
    {%- for name in white_papers %}
    SELECT
        '{{ name }}' AS dataset,
        'white_paper' AS kind,
        url,
        url AS fetched_url,
        page_url AS listing_url,
        white_paper AS series,
        edition::VARCHAR AS issue,
        NULL::DATE AS document_date,
        edition::INTEGER AS document_year,
        title,
        sha256,
        asset_sha256,
        page_count,
        retrieved_at AS fetched_at
    FROM {{ name }}.white_papers.documents
    UNION ALL
    {%- endfor %}
    {%- for name in councils %}
    -- 府省以外が出した資料は文字起こしを持たないので、ここには入れない
    SELECT
        '{{ name }}' AS dataset,
        'council_material' AS kind,
        url,
        url AS fetched_url,
        page_url AS listing_url,
        council AS series,
        meeting AS issue,
        -- 取得した日より後の日付は、規則の施行日などを開催日と読んだもの
        if(meeting_date <= retrieved_at::DATE, meeting_date, NULL) AS document_date,
        if(meeting_date <= retrieved_at::DATE, year(meeting_date), NULL)::INTEGER AS document_year,
        concat_ws(' ', label, title) AS title,
        sha256,
        asset_sha256,
        page_count,
        retrieved_at AS fetched_at
    FROM {{ name }}.councils.materials
    WHERE provider = 'government'
    UNION ALL
    {%- endfor %}
    {%- for name, url_column, fetched_url_column, at_column in plans %}
    SELECT
        '{{ name }}' AS dataset,
        'plans' AS kind,
        {{ url_column }} AS url,
        {{ fetched_url_column or url_column }} AS fetched_url,
        NULL AS listing_url,
        NULL AS series,
        NULL AS issue,
        NULL::DATE AS document_date,
        NULL::INTEGER AS document_year,
        title,
        sha256,
        NULL AS asset_sha256,
        page_count,
        {{ at_column }} AS fetched_at
    FROM {{ name }}.plans.documents
    {{- '\n    UNION ALL' if not loop.last }}
    {%- endfor %}
)

SELECT DISTINCT ON (l.dataset, l.url)
    l.dataset,
    p.publisher,
    p.publisher_legal_entity_number,
    l.* EXCLUDE (dataset)
FROM listed AS l
JOIN publishers AS p USING (dataset)
ORDER BY l.dataset, l.url, list_position(['white_paper', 'council_material', 'plans'], l.kind)
