#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for tool in pdfinfo pdftoppm node npm python3; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool" >&2; exit 1; }
done
# Local checks must never inherit a deployment or database target.
unset RELEASE_DB_DSN RELEASE_BASELINE_MANIFEST RELEASE_SCOPE DATABASE_URL
export RELEASE_MODE=local
bash homework-grading/scripts/verify-release.sh
python3 scripts/check-site.py
(cd homework-grading/scripts && python3 -m unittest discover -p 'test_*.py')
node 课程设计/WorkBuddy教师试训-2026-11-07/原型/selftest.cjs
