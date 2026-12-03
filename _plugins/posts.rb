# frozen_string_literal: true

module Blog
  # Checks that every post belongs to exactly one of the topics in the site's
  # topics data file, and uses a post's tagline as its meta description when it has none, so
  # search results and link previews show the tagline.
  class PostChecks < Jekyll::Generator
    priority :highest

    def generate(site)
      topics = Array(site.data["topics"]).map { |topic| topic["id"] }
      if topics.empty?
        raise Jekyll::Errors::FatalException, "_data/topics.yml must list at least one topic."
      end

      site.posts.docs.each do |post|
        topic = post.data["topic"]
        unless topic.is_a?(String) && topics.include?(topic)
          raise Jekyll::Errors::FatalException,
                "#{post.relative_path}: topic #{topic.inspect} must be one of: #{topics.join(', ')}. " \
                "A post has exactly one topic; the list is in _data/topics.yml."
        end
        post.data["description"] ||= post.data["tagline"] if post.data["tagline"]
      end
    end
  end
end
