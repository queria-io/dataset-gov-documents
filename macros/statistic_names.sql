{# データセットの説明から、統計の名前になりうるスキーマの題名とテーブルのトピックを取り出す。
   カタログに _tabledoc があればその表から、無ければ公開中のバージョンの説明 (commits/<ID>.json) から読む #}
{% macro statistic_names(dataset) %}
{%- set described = execute and run_query(
    "SELECT 1 FROM duckdb_tables() WHERE database_name = '" ~ dataset ~ "' AND schema_name = '_tabledoc' AND table_name = 'descriptions'"
) | length > 0 %}
{%- if described or not execute %}
    SELECT '{{ dataset }}' AS dataset, schema_name, regexp_replace(title, '[（(].*$', '') AS name, 1 AS priority
    FROM {{ dataset }}._tabledoc.descriptions
    WHERE schema_name <> '' AND table_name = '' AND column_name = '' AND language = 'ja'
    UNION ALL
    -- 1 つのスキーマに複数の統計があるとき（建設総合統計と建設工事受注動態統計調査など）の名前
    SELECT DISTINCT '{{ dataset }}', schema_name, topic, 2
    FROM {{ dataset }}._tabledoc.topics
    WHERE table_name <> '' AND column_name = '' AND language = 'ja' AND length(topic) >= 6
{%- else %}
    {#- read_json は maximum_object_size の 2 倍のメモリを読み取りごとに確保する。説明の JSON は 1 MB 未満 -#}
    {%- if env_var('FDL_INPUT_MANIFESTS', '') %}
        {%- set location = env_var('FDL_INPUT_MANIFESTS', '') ~ '/' ~ dataset ~ '/datapackage.json' %}
    {%- else %}
        {%- set root = 'https://data.queria.io/datasets/queria/' ~ dataset %}
        {%- set commit = run_query("SELECT refs ->> '$.\"refs/heads/main\"' FROM read_json('" ~ root ~ "/refs.json', columns = {refs: 'JSON'})").rows[0][0] %}
        {%- set location = root ~ '/commits/' ~ commit ~ '.json' %}
    {%- endif %}
    {%- set description %}read_json('{{ location | replace("'", "''") }}', maximum_object_size = 67108864, columns = {
        'fdl:schemas': 'STRUCT(name VARCHAR, title STRUCT(ja VARCHAR))[]',
        resources: 'STRUCT(name VARCHAR, topics STRUCT(ja VARCHAR[]))[]'
    }){% endset %}
    SELECT '{{ dataset }}' AS dataset, s.name AS schema_name, regexp_replace(s.title.ja, '[（(].*$', '') AS name, 1 AS priority
    FROM (SELECT unnest("fdl:schemas") AS s FROM {{ description }})
    UNION ALL
    SELECT DISTINCT '{{ dataset }}', schema_name, topic, 2
    FROM (
        SELECT split_part(r.name, '.', 1) AS schema_name, unnest(r.topics.ja) AS topic
        FROM (SELECT unnest(resources) AS r FROM {{ description }})
    )
    WHERE length(topic) >= 6
{%- endif %}
{% endmacro %}
