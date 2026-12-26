-- 統計の対応が指すページがある
SELECT s.page_id
FROM {{ ref('page_statistics') }} AS s
LEFT JOIN {{ ref('pages') }} AS p USING (page_id)
WHERE p.page_id IS NULL
