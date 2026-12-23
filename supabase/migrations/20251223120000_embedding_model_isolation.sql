-- Keep embeddings from different models in separate vector spaces.
--
-- Every embedded row now records the model that produced it (embedding_model)
-- and its dimension (embedding_dim). Vectors from different models are not
-- comparable, so the similarity functions only consider rows of the same model
-- as the query. The embedding column can no longer be fixed to 1024
-- dimensions because each model has its own size.

SET search_path TO public, extensions;

-- Existing vectors were all produced by voyage-4-large (1024 dimensions).
UPDATE documents
SET embedding_model = 'voyage-4-large',
    embedding_dim = 1024
WHERE embedding IS NOT NULL
  AND embedding_model IS NULL;

-- IVFFlat indexes require a fixed dimension, which per-model embeddings no
-- longer have. The similarity functions rank by a custom combined score, so no
-- vector index can serve them anyway.
DROP INDEX IF EXISTS documents_embedding_ivfflat;

-- The view depends on documents.embedding and must be recreated after the type change.
DROP VIEW IF EXISTS memory_messages;

ALTER TABLE documents ALTER COLUMN embedding TYPE vector USING embedding::vector;

CREATE VIEW memory_messages AS
SELECT
    'issue'::text AS source_type,
    documents.id AS source_id,
    (documents.payload -> 'repository'::text) ->> 'name'::text AS repo,
    ((documents.payload -> 'repository'::text) -> 'owner'::text) ->> 'login'::text AS owner,
    COALESCE(
      (documents.payload -> 'issue'::text) ->> 'html_url'::text,
      (documents.payload -> 'pull_request'::text) ->> 'html_url'::text
    ) AS source_url,
    COALESCE(
      (documents.payload -> 'issue'::text) ->> 'number'::text,
      (documents.payload -> 'pull_request'::text) ->> 'number'::text
    ) AS issue_number,
    documents.author_id,
    documents.markdown,
    documents.embedding,
    documents.created_at,
    documents.modified_at
FROM documents
WHERE documents.deleted_at IS NULL
  AND documents.embedding_status = 'ready'::text
  AND documents.embedding IS NOT NULL
  AND documents.doc_type IN ('issue', 'pull_request')
UNION ALL
SELECT
    'issue_comment'::text AS source_type,
    documents.id AS source_id,
    (documents.payload -> 'repository'::text) ->> 'name'::text AS repo,
    ((documents.payload -> 'repository'::text) -> 'owner'::text) ->> 'login'::text AS owner,
    (documents.payload -> 'comment'::text) ->> 'html_url'::text AS source_url,
    COALESCE(
      (documents.payload -> 'issue'::text) ->> 'number'::text,
      (documents.payload -> 'pull_request'::text) ->> 'number'::text
    ) AS issue_number,
    documents.author_id,
    documents.markdown,
    documents.embedding,
    documents.created_at,
    documents.modified_at
FROM documents
WHERE documents.deleted_at IS NULL
  AND documents.embedding_status = 'ready'::text
  AND documents.embedding IS NOT NULL
  AND documents.doc_type IN ('issue_comment', 'review_comment', 'pull_request_review');

DROP FUNCTION IF EXISTS find_similar_issues(VARCHAR, vector(1024), float8, INT);
DROP FUNCTION IF EXISTS find_similar_comments(vector(1024), float8, INT);
DROP FUNCTION IF EXISTS find_similar_issues_annotate(VARCHAR, vector(1024), float8, INT);
DROP FUNCTION IF EXISTS find_similar_comments_annotate(VARCHAR, vector(1024), float8, INT);
DROP FUNCTION IF EXISTS find_similar_issues_to_match(VARCHAR, vector(1024), float8, INT);

CREATE OR REPLACE FUNCTION find_similar_issues(current_id VARCHAR, query_embedding vector, threshold float8, top_k INT, query_model text DEFAULT 'voyage-4-large')
RETURNS TABLE(issue_id VARCHAR, similarity float8) AS $$
DECLARE
    current_repo TEXT;
    current_org TEXT;
BEGIN
    SELECT
        payload->'repository'->>'name'::text,
        payload->'repository'->'owner'->>'login'::text
    INTO current_repo, current_org
    FROM documents
    WHERE id = current_id
      AND doc_type = 'issue';

    RETURN QUERY
    SELECT sub.issue_id,
           sub.similarity
    FROM (
        SELECT id AS issue_id,
               ((0.8 * (1 - cosine_distance(query_embedding, embedding))) + 0.8 * (1 / (1 + l2_distance(query_embedding, embedding)))) as similarity
        FROM documents
        WHERE id <> current_id
            AND doc_type = 'issue'
            AND deleted_at IS NULL
            AND embedding IS NOT NULL
            AND embedding_model = query_model
            AND embedding_dim = vector_dims(query_embedding)
            AND COALESCE(payload->'repository'->>'name', '') = COALESCE(current_repo, '')
            AND COALESCE(payload->'repository'->'owner'->>'login', '') = COALESCE(current_org, '')
    ) sub
    WHERE sub.similarity > threshold
    ORDER BY sub.similarity DESC
    LIMIT top_k;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION find_similar_comments(query_embedding vector, threshold float8, top_k INT, query_model text DEFAULT 'voyage-4-large')
RETURNS TABLE(comment_id VARCHAR, similarity float8) AS $$
BEGIN
    RETURN QUERY
    SELECT sub.comment_id,
           sub.similarity
    FROM (
        SELECT id AS comment_id,
               ((0.8 * (1 - cosine_distance(query_embedding, embedding))) + 0.8 * (1 / (1 + l2_distance(query_embedding, embedding)))) as similarity
        FROM documents
        WHERE deleted_at IS NULL
            AND embedding IS NOT NULL
            AND embedding_model = query_model
            AND embedding_dim = vector_dims(query_embedding)
            AND doc_type IN ('issue_comment', 'review_comment', 'pull_request_review')
    ) sub
    WHERE sub.similarity > threshold
    ORDER BY sub.similarity DESC
    LIMIT top_k;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION find_similar_issues_annotate(current_id VARCHAR, query_embedding vector, threshold float8, top_k INT, query_model text DEFAULT 'voyage-4-large')
RETURNS TABLE(issue_id VARCHAR, similarity float8) AS $$
BEGIN
    RETURN QUERY
    SELECT sub.issue_id,
           sub.similarity
    FROM (
        SELECT id AS issue_id,
               ((0.7 * (1 - cosine_distance(query_embedding, embedding))) + 0.3 * (1 / (1 + l2_distance(query_embedding, embedding)))) as similarity
        FROM documents
        WHERE id <> current_id
            AND doc_type = 'issue'
            AND deleted_at IS NULL
            AND embedding IS NOT NULL
            AND embedding_model = query_model
            AND embedding_dim = vector_dims(query_embedding)
    ) sub
    WHERE sub.similarity > threshold
    ORDER BY sub.similarity DESC
    LIMIT top_k;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION find_similar_comments_annotate(current_id VARCHAR, query_embedding vector, threshold float8, top_k INT, query_model text DEFAULT 'voyage-4-large')
RETURNS TABLE(comment_id VARCHAR, similarity float8) AS $$
BEGIN
    RETURN QUERY
    SELECT sub.comment_id,
           sub.similarity
    FROM (
        SELECT id AS comment_id,
               ((0.7 * (1 - cosine_distance(query_embedding, embedding))) + 0.3 * (1 / (1 + l2_distance(query_embedding, embedding)))) as similarity
        FROM documents
        WHERE id <> current_id
            AND doc_type IN ('issue_comment', 'review_comment', 'pull_request_review')
            AND deleted_at IS NULL
            AND embedding IS NOT NULL
            AND embedding_model = query_model
            AND embedding_dim = vector_dims(query_embedding)
    ) sub
    WHERE sub.similarity > threshold
    ORDER BY sub.similarity DESC
    LIMIT top_k;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION find_similar_issues_to_match(current_id VARCHAR, query_embedding vector, threshold float8, top_k INT, query_model text DEFAULT 'voyage-4-large')
RETURNS TABLE(issue_id VARCHAR, similarity float8) AS $$
BEGIN
    RETURN QUERY
    SELECT sub.issue_id,
           sub.similarity
    FROM (
        SELECT id AS issue_id,
               ((0.8 * (1 - cosine_distance(query_embedding, embedding))) + 0.2 * (1 / (1 + l2_distance(query_embedding, embedding)))) as similarity
        FROM documents
        WHERE id <> current_id
            AND doc_type = 'issue'
            AND deleted_at IS NULL
            AND embedding IS NOT NULL
            AND embedding_model = query_model
            AND embedding_dim = vector_dims(query_embedding)
    ) sub
    WHERE sub.similarity > threshold
    ORDER BY sub.similarity DESC
    LIMIT top_k;
END;
$$ LANGUAGE plpgsql;
