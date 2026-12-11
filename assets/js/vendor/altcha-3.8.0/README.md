# ALTCHA 3.8.0

Unmodified files from the npm package `altcha@3.8.0` (MIT, see LICENSE.txt),
tarball sha256 87002b37e5a198f1ff8bba2916eb1a212b9f5c8fd87b50541f09afc33f2b4635:

- `lib.js` is `dist/lib/index.js`: the challenge solver.
- `pbkdf2-worker.js` is `dist/workers/pbkdf2.js`: the Web Worker that does the work.

`assets/js/altcha-form.js` uses them to solve the proof-of-work challenge that
Leads Hub's website-form endpoint issues (fedibtc/Leads-Hub, `routes/website-form.ts`,
which verifies with `altcha-lib` 2.x). They are served from this site, so no
third party sees the visitor. To update, replace both files from the same
release and check a submission end to end.
