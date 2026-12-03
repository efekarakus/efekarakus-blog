# Builds and serves the blog. Nothing is installed on your machine: the gems
# live in this image and the repository is mounted at /site at run time.
#
#   make serve   # http://localhost:4000 with live reload and drafts
#   make build   # production build into _site/

FROM ruby:3.4-slim-bookworm AS gems
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /site
COPY Gemfile Gemfile.lock ./
RUN bundle install --jobs 4 \
 && rm -rf /usr/local/bundle/cache

FROM ruby:3.4-slim-bookworm
# git lets jekyll-last-modified-at read each post's last commit date. The
# repository is mounted from the host, so git must trust any owner.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git \
 && rm -rf /var/lib/apt/lists/* \
 && git config --system --add safe.directory '*'
COPY --from=gems /usr/local/bundle /usr/local/bundle
ENV LANG=C.UTF-8
WORKDIR /site
EXPOSE 4000 35729
ENTRYPOINT ["bundle", "exec", "jekyll"]
# Polling notices saved files on every runtime; file events from a Mac host
# do not always reach the container.
CMD ["serve", "--host", "0.0.0.0", "--livereload", "--drafts", "--force_polling"]
