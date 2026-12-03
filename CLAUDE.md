# CLAUDE.md

A personal Jekyll blog at https://www.efekarakus.com/, built in a container and deployed to S3 and CloudFront by a manual GitHub Actions workflow. The README covers running, writing, and publishing.

## Commands

Every command runs in the container; do not install Ruby or gems on the host.

```sh
make serve   # preview at http://localhost:4000 with drafts and live reload
make build   # production build; fails on a broken figure or an unknown topic
```

Changes to the site config or to the plugins need `make serve` to be restarted.

## Must hold

- Post URLs never change. They come from Jekyll's `date` permalink style and each post's `categories`, and other sites link to them. Don't change either for an existing post.
- Every post has exactly one topic, from the topics data file; the default is `craft`. The build enforces it.
- No compute, database, or third-party runtime dependency. The output is static files for S3. Fonts and scripts are served from the site; scripts are plain JavaScript modules with no build step or npm packages.
- The site works without JavaScript: every article is listed, footnotes stay at the end of posts, and figures show a text version.
- Editing a post's file changes its "Last revised" date, which comes from git. Avoid bulk edits to old posts.

## Writing posts

Posts are markdown (kramdown, GFM input) with YAML front matter: `title`, `tagline`, and optionally `topic`, `favorite`, `categories`, `redirect_from`. The draft "A guide to writing on this site" documents every element a post can use, including callouts and the `flow` and `chart` figure blocks. Keep it up to date when adding or changing an element.

## Style

- Hand-drawn shapes (highlighter marks, pencil underlines, rough boxes) are SVG backgrounds produced by Sass functions, so colors in them are Sass values. The same colors are also CSS custom properties (`--hl-*` for highlighters, `--ink-*` for strokes and text) for everything else, including figures.
- Figures are drawn by JavaScript from JSON that a build plugin produces from the YAML in a `flow` or `chart` block. Validate new options in the plugin, so that mistakes fail the build with a message that names the post.
