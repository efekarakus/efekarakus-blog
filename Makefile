# Everything runs in a container, so the only requirement is a container
# runtime. The first one that works is picked: docker, then finch, then podman.
# Override it with `make serve CONTAINER=finch`. (`docker ps` rather than
# `docker info`, because Docker Desktop can answer the latter while refusing
# to run containers until you sign in.)
CONTAINER ?= $(shell \
	if docker ps >/dev/null 2>&1; then echo docker; \
	elif command -v finch >/dev/null 2>&1; then echo finch; \
	elif command -v podman >/dev/null 2>&1; then echo podman; \
	else echo docker; fi)
IMAGE ?= efekarakus-blog
PORT  ?= 4000
RUN    = $(CONTAINER) run --rm -v "$(CURDIR):/site"

.PHONY: serve build image clean docker-run docker-build

## Preview the site at http://localhost:4000 with drafts and live reload.
serve: image
	$(RUN) --init -it -p $(PORT):4000 -p 35729:35729 $(IMAGE)

## Build the production site into _site/, the folder the deploy uploads.
build: image
	$(RUN) -e JEKYLL_ENV=production $(IMAGE) build

## Build the container image. Cached layers make this fast after the first run.
image:
	$(CONTAINER) build -t $(IMAGE) .

clean:
	rm -rf _site .jekyll-cache .jekyll-metadata

# Older names for the same targets.
docker-run: serve
docker-build: build
