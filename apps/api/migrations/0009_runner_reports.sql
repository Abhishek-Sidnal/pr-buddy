-- Reviews that a run in runner mode reported, and the owners' switch for them.
--
-- A reported review is stored like a hosted one and marked with its source. Which repository,
-- pull request and run it belongs to comes from GitHub's signed token, never from the report. See
-- docs/DESIGN-RUNNER.md, section 16.

ALTER TABLE reviews
  ADD COLUMN source text NOT NULL DEFAULT 'hosted'
  CHECK (source IN ('hosted', 'runner'));

-- One report for each attempt of a run: the unique key is what makes a copied token useless.
CREATE TABLE runner_reports (
  review_id     uuid    PRIMARY KEY REFERENCES reviews (id) ON DELETE CASCADE,
  repository_id bigint  NOT NULL REFERENCES repositories (id) ON DELETE CASCADE,
  run_id        bigint  NOT NULL,
  run_attempt   integer NOT NULL,

  UNIQUE (repository_id, run_id, run_attempt)
);

-- What an installation's owners decided. No row means every setting has its default.
CREATE TABLE installation_settings (
  installation_id bigint      PRIMARY KEY,
  -- Whether runs in this installation's repositories may report their reviews.
  runner_reports  boolean     NOT NULL DEFAULT false,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Requests made to the model, and how many of them came back without a token count. Unknown for
-- reviews stored before these columns were filled.
ALTER TABLE ai_reviews
  ADD COLUMN request_count integer CHECK (request_count >= 0),
  ADD COLUMN unreported_request_count integer CHECK (unreported_request_count >= 0);

ALTER TABLE audit_events
  DROP CONSTRAINT audit_events_action_check,
  ADD CONSTRAINT audit_events_action_check
    CHECK (action IN (
      'ai-key-saved', 'ai-key-removed', 'runner-reports-enabled', 'runner-reports-disabled'
    ));
