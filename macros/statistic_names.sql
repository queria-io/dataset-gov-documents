{# データセットの説明から、統計の名前になりうるスキーマの題名とテーブルのトピックを取り出す。
   共通ビルドでは入力の固定目録を使用し、固定目録を渡さないビルドに限り旧カタログも調べる #}
{% macro statistic_names(dataset) %}
{%- set manifests = env_var('FDL_INPUT_MANIFESTS', '') %}
{%- set described = execute and not manifests and run_query(
    "SELECT 1 FROM duckdb_tables() WHERE database_name = '" ~ dataset ~ "' AND schema_name = '_tabledoc' AND table_name = 'descriptions'"
) | length > 0 %}
{%- if described or (not manifests and not execute) %}
    SELECT '{{ dataset }}' AS dataset, schema_name, regexp_replace(title, '[（(].*$', '') AS name, 1 AS priority
    FROM {{ dataset }}._tabledoc.descriptions
    WHERE schema_name <> '' AND table_name = '' AND column_name = '' AND language = 'ja'
    UNION ALL
    -- 1 つのスキーマに複数の統計があるとき（建設総合統計と建設工事受注動態統計調査など）の名前
    SELECT DISTINCT '{{ dataset }}', schema_name, topic, 2
    FROM {{ dataset }}._tabledoc.topics
    WHERE table_name <> '' AND column_name = '' AND language = 'ja' AND length(topic) >= 6
{%- else %}
    {%- if manifests %}
        {%- set location = manifests ~ '/' ~ dataset ~ '/datapackage.json' %}
    {%- else %}
        {%- set root = 'https://data.queria.io/datasets/queria/' ~ dataset %}
        {%- set commit = run_query("SELECT refs ->> '$.\"refs/heads/main\"' FROM read_json('" ~ root ~ "/refs.json', columns = {refs: 'JSON'})").rows[0][0] %}
        {%- set location = root ~ '/commits/' ~ commit ~ '.json' %}
    {%- endif %}
    {%- set description %}read_json('{{ location | replace("'", "''") }}', maximum_object_size = 67108864, columns = {
        languages: 'VARCHAR[]',
        'fdl:schemas': 'STRUCT(name VARCHAR, title JSON, "fdl:translations" JSON)[]',
        resources: 'STRUCT(name VARCHAR, topics STRUCT(ja VARCHAR[]), "fdl:keywords" VARCHAR[], "fdl:translations" JSON)[]'
    }){% endset %}
    SELECT '{{ dataset }}' AS dataset, s.name AS schema_name,
        regexp_replace(CASE
            WHEN json_type(s.title) = 'OBJECT' THEN s.title ->> '$.ja'
            WHEN lang = 'ja' THEN s.title ->> '$'
            ELSE s."fdl:translations" ->> '$.ja.title'
        END, '[（(].*$', '') AS name, 1 AS priority
    FROM (SELECT languages[1] AS lang, unnest("fdl:schemas") AS s FROM {{ description }})
    UNION ALL
    SELECT DISTINCT '{{ dataset }}', schema_name, topic, 2
    FROM (
        SELECT split_part(r.name, '.', 1) AS schema_name,
            unnest(coalesce(r.topics.ja, CASE WHEN lang = 'ja' THEN r."fdl:keywords"
                ELSE (r."fdl:translations" -> '$.ja.keywords')::VARCHAR[] END)) AS topic
        FROM (SELECT languages[1] AS lang, unnest(resources) AS r FROM {{ description }})
    )
    WHERE length(topic) >= 6
{%- endif %}
{% endmacro %}
