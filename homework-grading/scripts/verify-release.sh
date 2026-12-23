#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

mini="$project_dir/课程设计/WorkBuddy教师试训-2026-11-07/小程序原型"
if [[ "${RELEASE_MODE:-local}" = production ]]; then
  for required in RELEASE_BASELINE_MANIFEST RELEASE_SCOPE RELEASE_DB_DSN; do
    [[ -n "${!required:-}" ]] || { echo "production preflight missing $required" >&2; exit 2; }
  done
fi
if [[ ! -f "$mini/native-pages.test.js" ]]; then
  echo 'mini program tests unavailable' >&2
  exit 2
fi
echo 'mini program checks'
(cd "$mini" && node --test ./*.test.js) || { echo 'mini program checks failed' >&2; exit 1; }
echo 'mini program checks passed'
node --check "$project_dir/homework-grading/worker/domestic-worker.mjs"
node --check "$project_dir/homework-grading/worker/worker-supervisor.mjs"
node --check "$project_dir/homework-grading/worker/worker.mjs"
node --check "$project_dir/homework-grading/server/src/index.js"
node --check "$project_dir/homework-grading/server/src/schema-control.js"
node --check "$project_dir/homework-grading/server/src/migrate-schema.js"
node --test "$project_dir/homework-grading/scripts/release-integrity.test.mjs"
node --test "$project_dir/homework-grading/evals/test/"*.test.mjs
(cd "$project_dir/homework-grading/server" && npm test -- --test-concurrency=2 --test-reporter=dot)
(cd "$project_dir/homework-grading/worker" && node --test --test-concurrency=2 --test-reporter=dot test/*.test.mjs)
(cd "$project_dir/网站" && node --test --test-concurrency=2 --test-reporter=dot test/*.test.mjs && node build.mjs)

if [[ -n "${RELEASE_BASELINE_MANIFEST:-}" || -n "${RELEASE_SCOPE:-}" ]]; then
  test -n "${RELEASE_BASELINE_MANIFEST:-}" && test -n "${RELEASE_SCOPE:-}"
  candidate_manifest="$(mktemp)"
  trap 'rm -f "$candidate_manifest"' EXIT
  node "$project_dir/homework-grading/scripts/release-integrity.mjs" snapshot \
    --server "$project_dir/homework-grading/server" \
    --worker "$project_dir/homework-grading/worker" \
    --site "$project_dir/网站/dist" --out "$candidate_manifest"
  node "$project_dir/homework-grading/scripts/release-integrity.mjs" compare \
    --before "$RELEASE_BASELINE_MANIFEST" --after "$candidate_manifest" --scope "$RELEASE_SCOPE"
fi

if [[ -n "${RELEASE_DB_DSN:-}" ]]; then
  PGDATABASE="$RELEASE_DB_DSN" psql -X -v ON_ERROR_STOP=1 -f "$project_dir/homework-grading/scripts/release-idle-gate.sql"
fi

if [[ "${RELEASE_MODE:-local}" = production ]]; then
  echo 'production preflight passed; deployment and live validation still required'
else
  echo 'local release verification passed; no deployment verified'
fi
