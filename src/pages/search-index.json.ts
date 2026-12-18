import type { APIRoute } from "astro";
import { getPublishedBooks, hasNote } from "../lib/books";
import {
  formatShortDate,
  getPostTypeLabel,
  getPublishedPosts,
  getTopicCounts,
  getTopicLabel,
} from "../lib/posts";
import { stripMarkdown, type SearchItem } from "../lib/search";

export const GET: APIRoute = async () => {
  const [posts, books] = await Promise.all([getPublishedPosts(), getPublishedBooks()]);
  const topicCounts = getTopicCounts(posts);

  const postItems: SearchItem[] = posts.map((post) => {
    const year = post.data.publishedAt.getUTCFullYear();
    const shortDate = formatShortDate(post.data.publishedAt);
    return {
      id: `post-${post.id}`,
      kind: "post",
      title: post.data.title,
      url: `/writing/${post.id}/`,
      meta: `${getPostTypeLabel(post)} · ${shortDate} ${year}`,
      excerpt: post.data.description,
      tags: post.data.tags,
      body: stripMarkdown(post.body ?? ""),
    };
  });

  const bookItems: SearchItem[] = books.map((book) => {
    const noted = hasNote(book);
    return {
      id: `book-${book.id}`,
      kind: "book",
      title: book.data.title,
      url: noted ? `/books/#book-${book.id}` : `/books/reading-list/#book-${book.id}`,
      meta: `${book.data.author} · ${noted ? "Book note" : "Reading list"}`,
      excerpt: book.data.summary ?? "",
      body: noted ? stripMarkdown(book.body ?? "") : "",
    };
  });

  const topicItems: SearchItem[] = [...topicCounts.entries()].map(([topic, count]) => ({
    id: `topic-${topic}`,
    kind: "topic",
    title: getTopicLabel(topic),
    url: `/topics/${topic}/`,
    meta: `Topic · ${count} ${count === 1 ? "entry" : "entries"}`,
    excerpt: "",
    tags: [topic],
  }));

  const items: SearchItem[] = [...postItems, ...bookItems, ...topicItems];

  return new Response(JSON.stringify(items), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
    },
  });
};
