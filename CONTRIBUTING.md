# Contributing

**We welcome feedback and issue reports. We are currently not accepting external code contributions.**

Context Canvas is an author-led project. The maintainer sets the product direction and implements changes to the official distribution. We close external code pull requests without merging them. If you have an idea for the official project, please share it as an issue before investing time in an implementation.

## How to help

- [Report a bug](https://github.com/progerzua/context-canvas/issues/new) with the release tag, operating system, browser or Node version, steps to reproduce, and expected and actual behavior. Mention whether you used Static Canvas or the local Workspace.
- [Suggest a feature](https://github.com/progerzua/context-canvas/issues/new) by describing the task, where you got stuck, and any workaround you tried. Examples from real integrations are especially useful.
- Flag confusing documentation by linking to the section and describing what you expected to find.

Use small synthetic examples. Remove private code, credentials, local paths and identifying details from logs, screenshots and generated HTML. Report security concerns privately through the [security policy](SECURITY.md).

## Forks and integrations

You are welcome to fork, modify and redistribute Context Canvas under the [MIT license](LICENSE). This contribution policy applies to the upstream repository. You can build your own integrations using the [renderer and CLI](docs/INTEGRATION.md) and the [review schema](schemas/canvas-review-1.schema.json).

## Working in your own fork

Start from main in a short-lived branch. Follow the quick start in README, run `npm run fixture` once per clean copy, then run `npm test`. See the [development demos](docs/DEVELOPMENT.md) for isolated examples. Run `npm run check` for the browser suite with Chrome installed. Set CHROME to the executable on other platforms. Browser tests use temporary profiles. Keep examples synthetic and small. Include a regression test and a concise reproduction. For interface changes check both themes and narrow panes.

For a local preview of the demo site use `npm run pages` and open `_site/index.html`. The manual Pages workflow publishes only the Agent Hub demo site from main. Never add a private review, server directory or source checkout to the site.
