# Links & Backlinks · the pure model (core/state/links.ts)

For the DOM side (%51). The model decides; the DOM measures, draws and calls back. No function here touches
the DOM, git, storage or the network.

## The example
- `projects/p`: Collection `a` with Q1, C1, E1, T1, N1, L1, ns/Q1, ns/C1; `b` with R1, T1; the review `ns`.
- `projects/q`: another Project with its own Q1 → C1.
- `tour-t.json`: Tour `t` of `a` (q1 → c-wide C1:17–23 → c-narrow C1:20–22 → e1). Put it with the CLI: `node core/cli.mjs tour <root> p a examples/links/tour-t.json`.
- **C1:20–22 plays the role of the scenario's 135–137.** The fixture file has 23 lines.
- **T1:14–15 plays T1:24–27.** It is in Collection `a`, only in Q1's refs, and not in Tour `t`.

| What it shows | Where |
|---|---|
| refs and text naming the same lines → one link with both origins | Q1 → C1:20–22 |
| another range of the same block → another link | Q1 → C1:13 |
| only in refs, outside the Tour | Q1 → T1:14–15 |
| a chain for both modes | Q1 → C1, C1 → E1 |
| a cycle | Q1 → C1 → E1 → Q1 |
| a see chip: resolvable from the text (`navOnly`), in no list and no count | E1 → see R1 |
| a target outside the Collection (R1 is only in `b`) | E1 → R1 |
| old page markup (`data-ref`, no label) | N1 → C1:8–9 |
| no links at all | L1 |
| the same local ids in another namespace and another Project | ns/Q1 → ns/C1:8–9, q's Q1 → C1 |
| an old group step | `ns/walk` step 1 (ns/C1:8–9 with ns/Q1) |
| C1 twice in the Tour with different captions: two occurrences, two independent states | c-wide, c-narrow |

## Data in
`PageData.links: LinkInput[]` = `{ from, to, a?, b?, label, origin }`.
- In document order of each block: refs first, then the text.
- `from` and `to` are full gids.
- `label` is `""` when the author wrote none.
- `origin` is `refs | inline | markup | see`.

Built by render (%51) from the model's links. `label` and `origin` come into the model in a later commit of mine (`describe.mjs` / `project.mjs`).

## Functions (in the commits after the shared SHA)
- `buildLinkIndex(project, links, blocks) → LinkIndex`
  - `blocks`: every gid of the Project in its order (`PageData.blocks` ids). It tells a missing end and orders backlinks; kept as `index.blocks`;
  - once per catalog;
  - edges come only from links, never from Tour order or positions;
  - one link per `from + to + range`; labels and origins are gathered;
  - see chips are kept as `navOnly` links, only so that the chip in the text resolves like any link.
- `linksOf(index, gid, context: { members, articleBlocks? }) → { outgoing: LinkItem[], incoming: LinkItem[] }`
  - the two folded lists of a card or a Block View; `navOnly` (see) links are in neither list nor count;
  - the status of the other end: `in-article` (the current article shows it), `in-collection`, `off-collection` (shown with why, never added or switched), `missing`. Without `articleBlocks` (Block View), `in-article` is not given;
  - for an incoming item, `lines` is the lines of THIS block the link is about.
- `resolveLink(index, linkId, dir, context) → Resolution`
  - context: `{ view: ReadingView, provenance: ProvenanceIndex, members }`;
  - `ok`: a `BlockAddress` with `expected` fixed now (check it with `compareProvenance` / `materialPayload` on open, Back, update and reload), `about` (incoming: lines of the current block), `steps` for "To the step" (exact range first, then covering, with title, n and occurrence), `go` (the one to go to without asking, or null);
  - not `ok`: `missing-block` or `provenance-unresolved` with a message. Nothing similar is offered instead.
- `emptyPeek(ref, source, mode = "append") → PeekState`; `peekRootKey(root)` = `"<key>"` or `"<key>#<position>"`.
- `reducePeek(state, action, context: PeekContext = ResolveContext & { index }) → PeekState`, `parsePeekState(unknown) → PeekState | null`
  - pure: the given state is never changed; the reducer resolves each opened link itself (the DOM passes only the link id and direction);
  - `entry.cycle`: `{ slot, index }` of the card that already shows the target, or `{ slot: "", index: -1 }` when it is the article item itself; the DOM shows it as a repeat, never expands it by itself;
  - one state per pane, Collection and reading source, kept by the host like the article's state;
  - flat slots: a card never holds another;
  - `open` under an article item or inside a card. The same active link again closes it. Another link in an ancestor replaces its tail.
  - `replace` pushes onto the card's path (`back` pops); `append` opens the next card below.
  - `close` removes a card and everything below it.
  - `mode` applies from the next link.
  - a target already open above is marked `cycle` and not expanded by itself.
  - `reconcile` after a catalog, Collection or Tour change is idempotent:
    - a vanished occurrence loses only its own cards;
    - a look whose target vanished stays, marked unavailable;
    - neighbouring occurrences are untouched;
    - an old group's chain is dropped when its position now shows another block than the one its first look came from;
    - every look keeps the origin its address expected when it was opened (a new SHA reads as changed); status and places are refreshed;
    - with no article data (loading, error) nothing changes.
  - `parsePeekState`: a damaged, inconsistent (dangling root or parent, a loop) or other-version state is `null`; never throws.
