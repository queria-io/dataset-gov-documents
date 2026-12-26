{# ページの本文に出てくる名前。names は name・entity_id の列を持つ CTE で、名前は ends のどれかで終わる。
   名前の数 × ページの数だけ探すと時間がかかるので、ends が出てくる所ごとに、直前の文字と名前を後ろから比べる #}
{% macro name_mentions(names, ends) %}
WITH texts AS (
    SELECT page_id, translate(regexp_replace(text, '\s+', '', 'g'), '（）', '()') AS text
    FROM {{ ref('pages') }}
),

-- ends が出てくる所ごとの、直前の 80 文字までと次の 1 文字
places AS (
    {%- for end in ends %}
    SELECT
        page_id,
        right(array_to_string(part[greatest(1, nth - 3):nth], '{{ end }}'), 80) || '{{ end }}' AS before,
        left(part[nth + 1], 1) AS after
    FROM (
        SELECT page_id, part, unnest(range(1, len(part))) AS nth
        FROM (SELECT page_id, string_split(text, '{{ end }}') AS part FROM texts WHERE contains(text, '{{ end }}'))
    )
    {{- '\n    UNION ALL' if not loop.last }}
    {%- endfor %}
),

-- 同じ文が多くのページに出てくるので、文脈ごとに 1 回だけ比べる
contexts AS MATERIALIZED (
    SELECT row_number() OVER () AS context_id, before, after, list(page_id) AS page_ids
    FROM places
    -- 「医療法人」「事業者」「法律案」のような、別の語の一部は除く
    WHERE after NOT IN ('律', '人', '制', '案', '者')
    GROUP BY before, after
),

candidates AS MATERIALIZED (
    SELECT context_id, name_length, right(before, name_length) AS name
    FROM contexts
    CROSS JOIN (SELECT DISTINCT length(name) AS name_length FROM {{ names }})
    WHERE length(before) >= name_length
),

-- 終わりの位置が同じ名前は、いちばん長いものにする
matched AS (
    SELECT context_id, name_length, name, entity_id
    FROM candidates
    JOIN {{ names }} USING (name)
    QUALIFY row_number() OVER (PARTITION BY context_id ORDER BY name_length DESC) = 1
)

SELECT DISTINCT unnest(c.page_ids) AS page_id, m.entity_id, m.name
FROM matched AS m
JOIN contexts AS c USING (context_id)
-- 「金商法」の「商法」のような、長い語の一部は除く。「改正」「令和7年」などの直後は残す
WHERE regexp_matches(left(c.before, length(c.before) - m.name_length), '(^|[^一-龠ァ-ヶー]|[年正件])$')
{% endmacro %}
