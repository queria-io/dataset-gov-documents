{# ページに名前が出てくる法律と、e-Gov 法令検索の法令 ID の対応。1 行が 1 ページ × 1 法律。
   名前は、法令の題名と、e-Gov 法令検索にある略称から取る #}

WITH titles AS (
    SELECT law_id, law_title AS name, 1 AS priority
    FROM e_gov.laws.laws
    WHERE repeal_status = 'None' AND law_type IN ('Act', 'Constitution')
    UNION ALL
    SELECT law_id, unnest(string_split(abbreviation, ',')), 2
    FROM e_gov.laws.laws
    WHERE repeal_status = 'None' AND law_type = 'Act'
),

-- 題名と同じ略称は、題名の法律にする。2 つ以上の法律が使う名前は、どれを指すか決まらないので除く
names AS (
    SELECT name, any_value(law_id) AS entity_id
    FROM (
        SELECT DISTINCT law_id, priority, translate(regexp_replace(name, '\s+', '', 'g'), '（）', '()') AS name
        FROM titles
        QUALIFY priority = min(priority) OVER (PARTITION BY translate(regexp_replace(name, '\s+', '', 'g'), '（）', '()'))
    )
    WHERE regexp_matches(name, '(法|法律)$') AND length(name) BETWEEN 2 AND 80
    GROUP BY name
    HAVING count(*) = 1
),

mentions AS (
    {{ name_mentions('names', ['法', '法律']) }}
)

SELECT m.page_id, m.entity_id AS law_id, l.law_title, max_by(m.name, length(m.name)) AS mention
FROM mentions AS m
JOIN e_gov.laws.laws AS l ON l.law_id = m.entity_id
GROUP BY ALL
ORDER BY law_id, page_id
