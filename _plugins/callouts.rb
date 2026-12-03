# frozen_string_literal: true

module Blog
  # Turns GitHub-style alerts into callout boxes. In markdown:
  #
  #   > [!NOTE]
  #   > A note for the reader.
  #
  #   > [!TIP] Rule of thumb
  #   > A tip with its own title.
  #
  # The kinds are NOTE, TIP, IMPORTANT, WARNING and CAUTION. Text after the
  # marker replaces the default title.
  module Callouts
    TITLES = {
      "note" => "Note",
      "tip" => "Tip",
      "important" => "Important",
      "warning" => "Warning",
      "caution" => "Caution",
    }.freeze
    OPEN = %r{<blockquote>\s*<p>\[!(#{TITLES.keys.join('|')})\][ \t]*([^\n<]*)(?:<br\s*/?>)?\n?}i
    CLOSE = "</blockquote>"

    def self.apply(html)
      return html unless html.include?("[!")

      out = +""
      pos = 0
      while (match = OPEN.match(html, pos))
        close = matching_close(html, match.begin(0))
        break unless close

        kind = match[1].downcase
        title = match[2].strip
        title = TITLES[kind] if title.empty?
        body = html[match.end(0)...close]
        # The match ends inside the first paragraph. If the marker was alone in
        # it, drop the now empty paragraph; otherwise reopen it.
        body = body.match?(%r{\A\s*</p>}) ? body.sub(%r{\A\s*</p>}, "") : "<p>#{body}"

        out << html[pos...match.begin(0)]
        out << %(<aside class="callout callout-#{kind}"><p class="callout-title">#{title}</p>#{body}</aside>)
        pos = close + CLOSE.length
      end
      out << html[pos..]
    end

    # Index of the </blockquote> that closes the blockquote opening at start.
    def self.matching_close(html, start)
      depth = 0
      html.to_enum(:scan, %r{<blockquote\b|</blockquote>}).each do
        offset = Regexp.last_match.begin(0)
        next if offset < start

        depth += Regexp.last_match(0) == CLOSE ? -1 : 1
        return offset if depth.zero?
      end
      nil
    end
  end
end

Jekyll::Hooks.register [:pages, :documents], :post_convert do |doc|
  doc.content = Blog::Callouts.apply(doc.content) if doc.output_ext == ".html"
end
