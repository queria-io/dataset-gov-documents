{# 文書と国の予算事業（行政事業レビューの最新の年度）の対応。1 行が 1 つの PDF × 1 事業。
   事業のシートが「関係する計画・通知等」に挙げている文書と、事業の名前が本文に出てくる文書 #}

WITH projects AS (
    SELECT review_year, project_id, project_name
    FROM rssystem.review.projects
    WHERE review_year = (SELECT max(review_year) FROM rssystem.review.projects)
),

-- 「研究開発の推進」のような一般の言葉と区別できる名前だけを探す。同じ名前の事業が 2 つ以上あるものは除く
names AS (
    SELECT name, any_value(project_id) AS entity_id
    FROM (
        SELECT project_id, translate(regexp_replace(project_name, '\s+', '', 'g'), '（）', '()') AS name
        FROM projects
    )
    WHERE regexp_matches(name, '(事業|補助金|交付金|助成金)$') AND length(name) BETWEEN 8 AND 80
    GROUP BY name
    HAVING count(*) = 1
),

mentions AS (
    {{ name_mentions('names', ['事業', '補助金', '交付金', '助成金']) }}
),

named AS (
    SELECT p.sha256, m.entity_id AS project_id, count(DISTINCT p.page)::integer AS mention_page_count, min(p.page)::integer AS first_mention_page
    FROM mentions AS m
    JOIN {{ ref('pages') }} AS p USING (page_id)
    GROUP BY ALL
),

listed AS (
    SELECT DISTINCT d.sha256, r.project_id
    FROM {{ ref('documents') }} AS d
    JOIN rssystem.review.related_plans AS r ON r.plan_url = d.url
    JOIN projects USING (review_year, project_id)
)

SELECT
    sha256,
    projects.review_year,
    project_id,
    projects.project_name,
    listed.sha256 IS NOT NULL AS is_listed,
    coalesce(named.mention_page_count, 0) AS mention_page_count,
    named.first_mention_page
FROM listed
FULL JOIN named USING (sha256, project_id)
JOIN projects USING (project_id)
ORDER BY project_id, sha256
