{# 府省のデータセットの文書の一覧。1 行が 1 つの URL #}

{#- (データセット, 府省, URL の列, 取得した URL の列, 取得日時の列)。取得した URL の列が none のデータセットはシートの URL から取得している -#}
{%- set plans = [
    ('mlit', '国土交通省', 'source_url', none, 'retrieved_at'),
    ('mhlw', '厚生労働省', 'source_url', none, 'retrieved_at'),
    ('mext', '文部科学省', 'source_url', none, 'retrieved_at'),
    ('cao', '内閣府', 'source_url', none, 'retrieved_at'),
    ('maff', '農林水産省', 'source_url', none, 'retrieved_at'),
    ('cas', '内閣官房', 'url', 'fetched_url', 'fetched_at'),
    ('env', '環境省', 'url', none, 'fetched_at'),
    ('soumu', '総務省', 'source_url', none, 'retrieved_at'),
    ('meti', '経済産業省', 'source_url', 'fetched_url', 'retrieved_at'),
] %}

SELECT
    'mlit' AS dataset,
    '国土交通省' AS publisher,
    'white_paper' AS kind,
    source_url AS url,
    source_url AS fetched_url,
    sha256,
    title,
    page_count,
    retrieved_at AS fetched_at
FROM mlit.white_paper.documents
{%- for name, publisher, url_column, fetched_url_column, at_column in plans %}
UNION ALL
SELECT
    '{{ name }}' AS dataset,
    '{{ publisher }}' AS publisher,
    'plans' AS kind,
    {{ url_column }} AS url,
    {{ fetched_url_column or url_column }} AS fetched_url,
    sha256,
    title,
    page_count,
    {{ at_column }} AS fetched_at
FROM {{ name }}.plans.documents
{%- endfor %}
ORDER BY dataset, kind, url
