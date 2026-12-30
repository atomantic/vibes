# Security policy

Vibes (formerly SoliStation) is a static, client-side browser game: it has no
server-side component, accounts or network APIs, and stores only settings and
progress in the browser's `localStorage`. The included `serve.js` is a
development server and is not meant to be exposed to the internet.

If you find a security problem (for example, a way for a crafted URL to run
script in the page), please report it privately through
[GitHub's private vulnerability reporting](https://github.com/atomantic/vibes/security/advisories/new)
instead of opening a public issue. Fixes are made on `main`; there are no
separately supported release branches.
