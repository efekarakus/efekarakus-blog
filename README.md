My personal blog: [efekarakus.com](https://www.efekarakus.com/).

[Jekyll](https://jekyllrb.com/) turns the markdown posts into a static site, which is hosted on S3 behind CloudFront.

## Run it locally

You need a container runtime: Docker, Finch, or Podman. Nothing else gets installed on your machine.

```sh
make serve   # http://localhost:4000, with drafts, reloads when you save
make build   # the production site, in _site/
```

The first run builds the container image, which takes about 30 seconds. After that both commands start in a few seconds. The Makefile uses the first runtime that works; to pick one, run `make serve CONTAINER=finch`. With Finch, start its virtual machine first with `finch vm start`.

## Write a post

Add a markdown file to `_posts/` named `YYYY-MM-DD-title.md`:

```markdown
---
title: "Goodput degradation in rate-limited systems"
tagline: "Throttle at the entry to preserve useful work."
---

The post, in markdown.
```

The tagline shows under the title, on the home page, and in search results and link previews. Optional front matter:

- `topic: life` puts the post in a topic other than the default, `craft`. Topics are listed in `_data/topics.yml`. Every post has exactly one, and the home page filters by them.
- `favorite: true` adds a star next to the post on the home page.

Work in progress goes in `_drafts/`, without the date in the file name. Drafts show up with `make serve` and are never published.

The draft **"A guide to writing on this site"** (`_drafts/figures-guide.md`, at http://localhost:4000/guide/ in the preview) shows everything a post can use, with the markdown for each:

- highlights (`<mark>`), footnotes, which become margin notes on wide screens, and callouts (`> [!TIP]`)
- interactive diagrams of boxes and arrows, in a ` ```flow ` block
- line and bar charts, with sliders for their formulas, in a ` ```chart ` block

A mistake in a diagram or chart shows as a red box in its place while you preview. The production build fails on it, so it can't be published.

## Publish

Run the **Publish blog** workflow from the repository's Actions tab. It builds the site with `make build`, uploads `_site/` to the S3 bucket, and invalidates the CloudFront cache.

`infra/oidc.yaml` is the CloudFormation stack for the IAM role the workflow assumes. The workflow needs the `GH_ACTION_IAM_ROLE_ARN`, `S3_BUCKET_NAME`, and `CLOUDFRONT_ID` secrets.

## Design

The text is set in EB Garamond, a revival of Claude Garamond's 16th-century types, on a paper-colored background. Highlights, underlines, and boxes are drawn as SVGs with uneven lines and fills that spill past their outlines, in the style of Excalidraw. Diagrams follow React Flow: cards on a dotted canvas joined by curved edges.

The site loads no third-party code except Google Analytics. Fonts are served from the site itself, and the scripts are plain JavaScript with no build step and no dependencies.

The fonts are cut down to Latin characters (Turkish included) to keep them small. To add characters, such as Greek, subset the fonts again from the variable TTFs in the [Google Fonts repository](https://github.com/google/fonts/tree/main/ofl/ebgaramond) with [fonttools](https://github.com/fonttools/fonttools):

```sh
pyftsubset "EBGaramond[wght].ttf" --flavor=woff2 --no-hinting --desubroutinize \
  --unicodes="U+0000-017F,U+0218-021B,U+02BB-02DD,U+0300-0328,U+2000-22FF,U+25CA,U+2619,U+2766-2767,U+FB00-FB06,<new range>" \
  --layout-features="kern,liga,clig,calt,ccmp,locl,mark,mkmk,onum,lnum,pnum,tnum,smcp,c2sc,frac,numr,dnom,sups,subs,sinf,case,ordn" \
  --output-file=assets/fonts/eb-garamond-roman.woff2
```

Do the same for the italic, `EBGaramond-Italic[wght].ttf`.
