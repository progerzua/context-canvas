# Contributing

Start from main in a short-lived branch. Follow the quick start in README, run `npm run fixture` once per clean copy, then run `npm test`. See the [development demos](docs/DEVELOPMENT.md) for isolated examples. Run `npm run check` for the browser suite with Chrome installed. Set CHROME to the executable on other platforms. Browser tests use temporary profiles. Keep examples synthetic and small. Include a regression test and a concise reproduction. For interface changes check both themes and narrow panes.

For a local preview of the demo site use `npm run pages` and open `_site/index.html`. The manual Pages workflow publishes only the Agent Hub demo site from main. Never add a private review, server directory or source checkout to the site.
