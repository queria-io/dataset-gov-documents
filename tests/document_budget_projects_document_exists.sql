-- 予算事業の対応が指す文書がある
SELECT b.sha256
FROM {{ ref('document_budget_projects') }} AS b
LEFT JOIN {{ ref('documents') }} AS d USING (sha256)
WHERE d.sha256 IS NULL
