# Security

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub:
**Security → Report a vulnerability** on this repository. Include what you
found, how to reproduce it and what an attacker could do with it.

You'll get a reply within a few days. Once it's fixed, you're welcome to be
credited in the release notes.

## What's in place

- The API sends a Content-Security-Policy, HSTS and the usual hardening
  headers (helmet, `src/app.setup.ts`) and rate limits requests (throttler).
- CI pins every action to a commit, runs with read-only tokens, scans the code
  (CodeQL), blocks vulnerable or copyleft dependencies on pull requests, and
  audits production dependencies.
- Release images are published with signed build provenance and an SBOM and are
  scanned for vulnerabilities.
- Dependabot keeps dependencies, actions and base images current.
