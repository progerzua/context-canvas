#!/bin/bash
# Build the synthetic repository of the diff reference fixture: core/test/fixtures/diff-pair/repo, two commits
# tagged v-base and v-head. Fixed authors, dates and config, so the SHAs are the same on every machine. Refuses to touch an
# existing repo folder. What changes between base and head:
#   svc/jobs.py        line 121 was a permission check; head 121 is the action, 122–123 are added, base 122 is head 124
#   svc/cancel.py      the function legacy_cancel (lines 1–4) is deleted, keep() stays
#   svc/old.py         deleted file          svc/new.py      new file
#   svc/eof.txt        base has no newline at the end, head has one; line 2 changes
#   svc/crlf.py        CRLF line ends, line 2 changes
#   svc/multi.py       two changes far apart: two hunks
#   svc/before_name.py → svc/after_name.py   renamed with one changed line
#   svc/same_name.py   → svc/moved_name.py   renamed, content unchanged (pure rename)
#   svc/run.sh         mode 100644 → 100755 only
#   docs/нотатки план.md   a path with Unicode and a space, line 1 changes
#   assets/logo.bin    binary, changed
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
R="$HERE/repo"
if [ -e "$R" ]; then echo "exists: $R (remove it yourself to rebuild)"; exit 1; fi
mkdir -p "$R/svc" "$R/docs" "$R/assets"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME=Fixture GIT_AUTHOR_EMAIL=fixture@example.invalid
export GIT_COMMITTER_NAME=Fixture GIT_COMMITTER_EMAIL=fixture@example.invalid
g() { git -C "$R" -c init.defaultBranch=main -c commit.gpgsign=false -c tag.gpgsign=false -c core.autocrlf=false -c core.filemode=true "$@"; }
g init -q

filler() { local p=$1 n=$2 i; for ((i = 1; i <= n; i++)); do printf '    %s_%d = compute(%d)  # filler %d\n' "$p" "$i" "$i" "$i"; done; }
# svc/jobs.py, 140 lines: line 1 the def, 2–120 step_1..step_119, 121 the check, 122–140 tail_1..tail_19
{ printf 'def run(job, user):\n'; filler step 119; printf '    if not user.can_run(job): raise PermissionError(job.id)\n'; filler tail 19; } > "$R/svc/jobs.py"
printf 'def legacy_cancel(job):\n    job.state = "cancelled"\n    return job\n\ndef keep():\n    return 1\n' > "$R/svc/cancel.py"
printf 'obsolete = True\n' > "$R/svc/old.py"
printf 'line one\nline two\nlast line without newline' > "$R/svc/eof.txt"
printf 'a = 1\r\nb = 2\r\nc = 3\r\n' > "$R/svc/crlf.py"
for ((i = 1; i <= 30; i++)); do printf 'value_%d = %d\n' "$i" "$i"; done > "$R/svc/multi.py"
printf 'name = "before"\nkind = "renamed"\nsize = 3\n' > "$R/svc/before_name.py"
printf 'same = True\n' > "$R/svc/same_name.py"
printf '#!/bin/sh\necho run\n' > "$R/svc/run.sh"
printf 'Перший рядок\nДругий рядок\n' > "$R/docs/нотатки план.md"
printf '\x00\x01\x02base\x00' > "$R/assets/logo.bin"
g add -A
GIT_AUTHOR_DATE="2026-12-01T10:00:00Z" GIT_COMMITTER_DATE="2026-12-01T10:00:00Z" g commit -q -m "Base: jobs check permissions"
g tag v-base

# head
{ printf 'def run(job, user):\n'; filler step 119; printf '    job.start()\n    audit(job, user)\n    notify(user)\n'; filler tail 19; } > "$R/svc/jobs.py"
printf 'def keep():\n    return 1\n' > "$R/svc/cancel.py"
g rm -q svc/old.py
printf 'fresh = True\n' > "$R/svc/new.py"
printf 'line one\nline TWO\nlast line now with newline\n' > "$R/svc/eof.txt"
printf 'a = 1\r\nb = 20\r\nc = 3\r\n' > "$R/svc/crlf.py"
for ((i = 1; i <= 30; i++)); do v=$i; [ $i -eq 2 ] && v=22; [ $i -eq 28 ] && v=280; printf 'value_%d = %d\n' "$i" "$v"; done > "$R/svc/multi.py"
g mv svc/before_name.py svc/after_name.py
printf 'name = "after"\nkind = "renamed"\nsize = 3\n' > "$R/svc/after_name.py"
g mv svc/same_name.py svc/moved_name.py
g update-index --chmod=+x svc/run.sh; chmod +x "$R/svc/run.sh"
printf 'Перший рядок, змінений\nДругий рядок\n' > "$R/docs/нотатки план.md"
printf '\x00\x01\x02head\x00' > "$R/assets/logo.bin"
g add -A
GIT_AUTHOR_DATE="2026-12-02T10:00:00Z" GIT_COMMITTER_DATE="2026-12-02T10:00:00Z" g commit -q -m "Head: start, audit and notify"
g tag v-head
echo "base $(g rev-parse v-base) head $(g rev-parse v-head)"
