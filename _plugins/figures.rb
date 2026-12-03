# frozen_string_literal: true

require "cgi"
require "json"
require "yaml"

module Blog
  # Interactive figures, written as fenced code blocks in a post:
  #
  #   ```flow     a diagram of boxes and arrows
  #   ```chart    a line or bar chart, optionally with sliders
  #
  # The body of the block is YAML. This plugin checks it while the site
  # builds and replaces the code block with a <figure> that the figure
  # scripts draw in the browser. Readers without JavaScript, including feed
  # readers, get a text version of the figure instead.
  #
  # A mistake in a figure shows up as an error box on the page during
  # `make serve`, and fails `make build` so it can't be published.
  #
  # The draft "A guide to writing on this site" shows every option.
  module Figures
    class Error < StandardError; end

    COLORS = %w[paper yellow rose sky mint lilac peach].freeze
    SERIES_COLORS = %w[rose sky mint lilac peach yellow].freeze
    # Kramdown writes plain <pre><code> for languages Rouge doesn't know, and
    # Rouge's wrapper for the ones it does; match both.
    BLOCK = %r{
      <pre><code\ class="language-(?<plain>flow|chart)">(?<plain_body>.*?)</code></pre>
      |
      <div\ class="language-(?<rouge>flow|chart)\ highlighter-rouge">\s*<div\ class="highlight">\s*
      <pre\ class="highlight"><code>(?<rouge_body>.*?)</code></pre>\s*</div>\s*</div>
    }mx
    ARROW = /\A\s*(.+?)\s*(<->|->|--)\s*(.+?)\s*\z/
    ARROWS = { "->" => "end", "<->" => "both", "--" => "none" }.freeze
    IDENTIFIER = /\A[A-Za-z_][A-Za-z0-9_]*\z/

    def self.apply(doc)
      count = 0
      doc.content = doc.content.gsub(BLOCK) do
        match = Regexp.last_match
        kind = match[:plain] || match[:rouge]
        source = CGI.unescapeHTML((match[:plain_body] || match[:rouge_body]).gsub(/<[^>]*>/, ""))
        count += 1
        begin
          Figure.new(doc, kind, source).to_html
        rescue Error, Psych::Exception => e
          message = "#{doc.relative_path}: #{kind} figure ##{count}: #{e.message}"
          raise Jekyll::Errors::FatalException, message if Jekyll.env == "production"

          Jekyll.logger.error "Figure:", message
          %(<div class="viz-error" role="alert"><strong>This #{kind} figure has a mistake.</strong> ) +
            %(#{CGI.escapeHTML(e.message)}</div>)
        end
      end
    end

    # YAML 1.1, which Ruby reads, turns yes, no, on, and off into true and
    # false. In a diagram those are labels ("Throttled? -> retry: yes"), so
    # figures follow YAML 1.2: only true and false are booleans.
    class Scanner < Psych::ScalarScanner
      def tokenize(string)
        return string if string.match?(/\A(?:y|n|yes|no|on|off)\z/i)

        super
      end
    end

    def self.load_yaml(source)
      loader = Psych::ClassLoader::Restricted.new([], [])
      Psych::Visitors::NoAliasRuby.new(Scanner.new(loader), loader).accept(Psych.parse(source))
    end

    # One figure: parses its YAML, checks it, and renders the placeholder.
    class Figure
      def initialize(doc, kind, source)
        @doc = doc
        @kind = kind
        spec = Figures.load_yaml(source)
        raise Error, "the block must be a YAML mapping such as `nodes:` and `edges:`" unless spec.is_a?(Hash)

        @config = kind == "flow" ? flow(spec) : chart(spec)
      end

      def to_html
        classes = ["viz", "viz-#{@kind}"]
        classes << "viz-wide" if @config["wide"]
        title = @config["title"] ? %(<p class="viz-title">#{@config['title']}</p>) : ""
        caption = @config["caption"] ? %(<figcaption>#{@config['caption']}</figcaption>) : ""
        json = CGI.escapeHTML(JSON.generate(@config))
        <<~HTML
          <figure class="#{classes.join(' ')}" data-viz="#{@kind}" data-viz-config="#{json}">#{title}<div class="viz-fallback">#{fallback}</div>#{caption}</figure>
        HTML
      end

      private

      # ---- flow ------------------------------------------------------------

      FLOW_KEYS = %w[title caption direction height wide nodes edges steps].freeze
      NODE_KEYS = %w[id label detail color shape x y rank].freeze
      EDGE_KEYS = %w[id from to label arrow style animated curve].freeze
      STEP_KEYS = %w[text focus].freeze
      SHAPES = %w[box pill circle database note text].freeze
      STYLES = %w[solid dashed dotted].freeze
      CURVES = %w[bezier step straight].freeze

      def flow(spec)
        check_keys(spec, FLOW_KEYS, "the diagram")
        nodes = list(spec["nodes"], "nodes", required: true).each_with_index.map { |n, i| node(n, i) }
        ids = nodes.map { |n| n["id"] }
        duplicate = ids.find { |id| ids.count(id) > 1 }
        raise Error, "two nodes have the id #{duplicate.inspect}" if duplicate

        edges = list(spec["edges"], "edges").each_with_index.map { |e, i| edge(e, i, ids) }
        edges.each_with_object(Hash.new(0)) do |e, seen|
          next if e["id"]

          base = "#{e['from']}->#{e['to']}"
          seen[base] += 1
          e["id"] = seen[base] == 1 ? base : "#{base}##{seen[base]}"
        end
        positioned = nodes.count { |n| n.key?("x") }
        if positioned.positive? && positioned < nodes.size
          raise Error, "either every node has x and y, or none does (then the layout is automatic)"
        end

        direction = (spec["direction"] || "LR").to_s.upcase
        raise Error, "direction must be LR (left to right) or TB (top to bottom)" unless %w[LR TB].include?(direction)

        {
          "title" => inline(spec["title"]),
          "caption" => inline(spec["caption"]),
          "direction" => direction,
          "height" => number(spec["height"], "height"),
          "wide" => spec["wide"] == true,
          "nodes" => nodes,
          "edges" => edges,
          "steps" => list(spec["steps"], "steps").each_with_index.map { |s, i| step(s, i, ids, edges) },
        }.compact
      end

      def node(value, index)
        value = { "id" => value } if value.is_a?(String) || value.is_a?(Numeric)
        raise Error, "node ##{index + 1} must be an id or a mapping with an `id:`" unless value.is_a?(Hash)

        check_keys(value, NODE_KEYS, "node ##{index + 1}")
        id = value["id"]&.to_s
        raise Error, "node ##{index + 1} needs an `id:`" if id.nil? || id.empty?

        where = "node #{id.inspect}"
        shape = (value["shape"] || "box").to_s
        raise Error, "#{where}: shape must be one of #{SHAPES.join(', ')}" unless SHAPES.include?(shape)
        if value.key?("x") != value.key?("y")
          raise Error, "#{where}: give both x and y, or neither"
        end

        {
          "id" => id,
          "label" => inline(value["label"] || id),
          "detail" => inline(value["detail"]),
          "color" => color(value["color"], where, "paper"),
          "shape" => shape,
          "x" => number(value["x"], "#{where} x"),
          "y" => number(value["y"], "#{where} y"),
          "rank" => integer(value["rank"], "#{where} rank"),
        }.compact
      end

      def edge(value, index, ids)
        where = "edge ##{index + 1}"
        options = {}
        if value.is_a?(String)
          from, arrow, to = arrow!(value, where)
        elsif value.is_a?(Hash) && value.size == 1 && value.keys.first.to_s.match?(ARROW) && !value.key?("from")
          key, rest = value.first
          from, arrow, to = arrow!(key, where)
          options = rest.is_a?(Hash) ? rest : { "label" => rest }
        elsif value.is_a?(Hash)
          options = value
          from = value["from"]&.to_s
          to = value["to"]&.to_s
          arrow = nil
        else
          raise Error, "#{where} must look like `a -> b`, `a -> b: label`, or a mapping with from: and to:"
        end
        check_keys(options, EDGE_KEYS, where)
        raise Error, "#{where} needs both ends, like `a -> b`" if from.to_s.empty? || to.to_s.empty?

        where = "edge #{from} -> #{to}"
        [from, to].each do |id|
          raise Error, "#{where}: there is no node with the id #{id.inspect}" unless ids.include?(id)
        end
        style = (options["style"] || "solid").to_s
        raise Error, "#{where}: style must be one of #{STYLES.join(', ')}" unless STYLES.include?(style)
        curve = (options["curve"] || "bezier").to_s
        raise Error, "#{where}: curve must be one of #{CURVES.join(', ')}" unless CURVES.include?(curve)
        arrow = (options["arrow"] || arrow || "end").to_s
        raise Error, "#{where}: arrow must be end, both, or none" unless ARROWS.value?(arrow)

        {
          "id" => options["id"]&.to_s,
          "from" => from,
          "to" => to,
          "label" => inline(options["label"]),
          "arrow" => arrow,
          "style" => style,
          "curve" => curve,
          "animated" => options["animated"] == true,
        }.compact
      end

      def arrow!(text, where)
        match = ARROW.match(text.to_s)
        raise Error, "#{where}: #{text.inspect} must look like `a -> b`, `a <-> b`, or `a -- b`" unless match

        [match[1], ARROWS.fetch(match[2]), match[3]]
      end

      def step(value, index, ids, edges)
        value = { "text" => value } if value.is_a?(String)
        raise Error, "step ##{index + 1} must be text or a mapping with text: and focus:" unless value.is_a?(Hash)

        check_keys(value, STEP_KEYS, "step ##{index + 1}")
        focus = list(value["focus"], "step ##{index + 1} focus").map do |ref|
          ref = ref.to_s
          next ref if ids.include?(ref) || edges.any? { |e| e["id"] == ref }

          match = ARROW.match(ref)
          found = match && edges.find { |e| e["from"] == match[1] && e["to"] == match[3] }
          raise Error, "step ##{index + 1}: focus #{ref.inspect} is not a node id or an edge like `a -> b`" unless found

          found["id"]
        end
        { "text" => inline(value["text"]) || "", "focus" => focus }
      end

      # ---- chart -----------------------------------------------------------

      CHART_KEYS = %w[type title caption height wide x y params series annotations].freeze
      AXIS_KEYS = %w[label min max unit format].freeze
      PARAM_KEYS = %w[name label min max step value unit].freeze
      SERIES_KEYS = %w[name fn data color style fill].freeze
      ANNOTATION_KEYS = %w[x y label].freeze
      FORMATS = %w[number percent].freeze
      RESERVED = %w[x pi e min max abs sqrt exp log log2 log10 pow floor ceil round sin cos tan clamp].freeze

      def chart(spec)
        check_keys(spec, CHART_KEYS, "the chart")
        type = (spec["type"] || "line").to_s
        raise Error, "type must be line or bar" unless %w[line bar].include?(type)

        params = list(spec["params"], "params").each_with_index.map { |p, i| param(p, i) }
        series = list(spec["series"], "series", required: true).each_with_index.map { |s, i| series(s, i, type) }
        {
          "type" => type,
          "title" => inline(spec["title"]),
          "caption" => inline(spec["caption"]),
          "height" => number(spec["height"], "height"),
          "wide" => spec["wide"] == true,
          "x" => axis(spec["x"], "x"),
          "y" => axis(spec["y"], "y"),
          "params" => params,
          "series" => series,
          "annotations" => list(spec["annotations"], "annotations").each_with_index.map { |a, i| annotation(a, i) },
        }.compact
      end

      def axis(value, name)
        return {} if value.nil?

        value = { "label" => value } if value.is_a?(String)
        raise Error, "#{name}: must be a label or a mapping with label:, min:, max:" unless value.is_a?(Hash)

        check_keys(value, AXIS_KEYS, "axis #{name}")
        format = (value["format"] || "number").to_s
        raise Error, "axis #{name}: format must be number or percent" unless FORMATS.include?(format)

        {
          "label" => inline(value["label"]),
          "min" => expression(value["min"], "axis #{name} min"),
          "max" => expression(value["max"], "axis #{name} max"),
          "unit" => value["unit"]&.to_s,
          "format" => format,
        }.compact
      end

      def param(value, index)
        raise Error, "param ##{index + 1} must be a mapping with name:, min:, max:" unless value.is_a?(Hash)

        check_keys(value, PARAM_KEYS, "param ##{index + 1}")
        name = value["name"].to_s
        unless name.match?(IDENTIFIER) && !RESERVED.include?(name)
          raise Error, "param ##{index + 1}: name #{name.inspect} must be a word like `n` or `rate` (not #{RESERVED.join(', ')})"
        end

        min = number(value["min"], "param #{name} min")
        max = number(value["max"], "param #{name} max")
        raise Error, "param #{name}: needs min: and max:, with min below max" unless min && max && min < max

        step = number(value["step"], "param #{name} step") || ((max - min) / 100.0)
        initial = number(value["value"], "param #{name} value") || min
        {
          "name" => name,
          "label" => inline(value["label"] || name),
          "min" => min, "max" => max, "step" => step, "value" => initial.clamp(min, max),
          "unit" => value["unit"]&.to_s,
        }.compact
      end

      def series(value, index, type)
        raise Error, "series ##{index + 1} must be a mapping with name: and fn: or data:" unless value.is_a?(Hash)

        check_keys(value, SERIES_KEYS, "series ##{index + 1}")
        name = (value["name"] || "Series #{index + 1}").to_s
        where = "series #{name.inspect}"
        if value.key?("fn") == value.key?("data")
          raise Error, "#{where}: give either fn: (a formula of x) or data:, not both"
        end
        raise Error, "#{where}: bar charts take data:, not fn:" if type == "bar" && value.key?("fn")

        style = (value["style"] || "solid").to_s
        raise Error, "#{where}: style must be one of #{STYLES.join(', ')}" unless STYLES.include?(style)

        {
          "name" => name,
          "fn" => value["fn"]&.to_s,
          "data" => value.key?("data") ? data(value["data"], where, type) : nil,
          "color" => color(value["color"], where, SERIES_COLORS[index % SERIES_COLORS.size]),
          "style" => style,
          "fill" => value["fill"] == true,
        }.compact
      end

      def data(value, where, type)
        pairs = value.is_a?(Hash) ? value.to_a : value
        unless pairs.is_a?(Array) && pairs.all? { |p| p.is_a?(Array) && p.size == 2 }
          raise Error, "#{where}: data must be a list of [x, y] pairs" + (type == "bar" ? " or a mapping of label: value" : "")
        end

        pairs.map do |x, y|
          raise Error, "#{where}: #{y.inspect} is not a number" unless y.is_a?(Numeric)

          if type == "bar"
            [x.to_s, y]
          else
            raise Error, "#{where}: #{x.inspect} is not a number" unless x.is_a?(Numeric)

            [x, y]
          end
        end
      end

      def annotation(value, index)
        raise Error, "annotation ##{index + 1} must be a mapping with x: or y:, and label:" unless value.is_a?(Hash)

        check_keys(value, ANNOTATION_KEYS, "annotation ##{index + 1}")
        raise Error, "annotation ##{index + 1}: give x: (a vertical line) or y: (a horizontal line)" unless value.key?("x") ^ value.key?("y")

        {
          "x" => expression(value["x"], "annotation ##{index + 1} x"),
          "y" => expression(value["y"], "annotation ##{index + 1} y"),
          "label" => inline(value["label"]),
        }.compact
      end

      # ---- fallback text for readers without JavaScript ----------------------

      def fallback
        url = "#{@doc.site.config['url']}#{@doc.url}"
        link = %(<a href="#{CGI.escapeHTML(url)}">the interactive version</a>)
        if @kind == "flow"
          label = ->(id) { strip(@config["nodes"].find { |n| n["id"] == id }["label"]) }
          items = @config["edges"].map do |e|
            arrow = { "end" => "→", "both" => "↔", "none" => "—" }.fetch(e["arrow"])
            text = "#{label.call(e['from'])} #{arrow} #{label.call(e['to'])}"
            text += ": #{strip(e['label'])}" if e["label"]
            "<li>#{text}</li>"
          end
          items = @config["nodes"].map { |n| "<li>#{strip(n['label'])}</li>" } if items.empty?
          %(<p>A diagram (see #{link}):</p><ul>#{items.join}</ul>)
        else
          names = @config["series"].map { |s| strip(s["name"]) }.join(", ")
          %(<p>A chart of #{CGI.escapeHTML(names)} (see #{link}).</p>)
        end
      end

      # ---- helpers -------------------------------------------------------------

      def check_keys(hash, allowed, where)
        unknown = hash.keys.map(&:to_s) - allowed
        return if unknown.empty?

        raise Error, "#{where} has an unknown option `#{unknown.first}`. Options: #{allowed.join(', ')}"
      end

      def list(value, name, required: false)
        raise Error, "`#{name}:` is required" if required && value.nil?
        return [] if value.nil?
        raise Error, "`#{name}:` must be a list" unless value.is_a?(Array)

        value
      end

      def color(value, where, default)
        return default if value.nil?
        return value.to_s if COLORS.include?(value.to_s)

        raise Error, "#{where}: color must be one of #{COLORS.join(', ')}"
      end

      def number(value, where)
        return nil if value.nil?
        raise Error, "#{where} must be a number" unless value.is_a?(Numeric)

        value
      end

      def integer(value, where)
        return nil if value.nil?
        raise Error, "#{where} must be a whole number" unless value.is_a?(Integer)

        value
      end

      # A number, or a formula such as "60 / n" that the browser evaluates.
      def expression(value, where)
        return nil if value.nil?
        return value if value.is_a?(Numeric)
        return value if value.is_a?(String) && !value.strip.empty?

        raise Error, "#{where} must be a number or a formula"
      end

      # Markdown for a single line of text (labels, captions, step text).
      def inline(text)
        return nil if text.nil?

        converter = @doc.site.find_converter_instance(Jekyll::Converters::Markdown)
        converter.convert(text.to_s).strip.sub(%r{\A<p>(.*)</p>\z}m, '\1')
      end

      def strip(html)
        html.to_s.gsub(/<[^>]*>/, "")
      end
    end
  end
end

Jekyll::Hooks.register [:pages, :documents], :post_convert do |doc|
  next unless doc.output_ext == ".html"

  Blog::Figures.apply(doc) if doc.content.include?("language-flow") || doc.content.include?("language-chart")
end
