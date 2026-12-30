const compactId = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i;

function databaseId(input: string) {
  let value = input.trim();
  if (value.startsWith("https://")) {
    try {
      const url = new URL(value);
      if (!/(^|\.)notion\.(so|site|com)$/.test(url.hostname)) throw new Error();
      value = url.pathname.match(/([a-f0-9]{32}|[a-f0-9-]{36})\/?$/i)?.[1] ?? "";
    } catch { throw new Error("database"); }
  }
  const compact = value.replaceAll("-", "");
  if (!compactId.test(compact)) throw new Error("database");
  return compact.toLowerCase().replace(compactId, "$1-$2-$3-$4-$5");
}

async function notion<T>(token: string, path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch("https://api.notion.com/v1/" + path, {
    method, credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
    headers: { Authorization: "Bearer " + token, "Notion-Version": "2026-03-11", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (response.status === 401) throw new Error("token");
  if (response.status === 403 || response.status === 404) throw new Error("access");
  if (response.status === 429) throw new Error("busy");
  if (response.status === 400) throw new Error("invalid");
  if (!response.ok) throw new Error("temporary");
  return response.json();
}

export async function connectDatabase(database: string, token: string) {
  const id = databaseId(database);
  const db = await notion<{ title: { plain_text: string }[]; data_sources: { id: string; name: string }[] }>(token, "databases/" + id);
  if (db.data_sources.length !== 1) throw new Error("schema");
  const source = databaseId(db.data_sources[0].id);
  const path = "data_sources/" + source;
  const schema = await notion<{ properties: Record<string, { type: string }> }>(token, path);
  const column = schema.properties["LightGym ID"];
  if (!column) {
    await notion(token, path, "PATCH", { properties: { "LightGym ID": { rich_text: {} } } });
  } else if (column.type !== "rich_text") throw new Error("schema");
  return { source, name: db.title.map(t => t.plain_text).join("") || db.data_sources[0].name || id };
}

interface PageContent { title: string; markdown: string }

interface PageRef { id: string; last_edited_time?: string }

export async function findNotionPage(token: string, source: string, id: string) {
  const found = await notion<{ results: PageRef[] }>(token, "data_sources/" + databaseId(source) + "/query", "POST", {
    filter: { property: "LightGym ID", rich_text: { equals: id } }, page_size: 2,
  });
  if (found.results.length > 1) throw new Error("duplicate");
  return found.results[0] ?? null;
}

function propertiesFor(id: string, content: PageContent) {
  const richText = (content: string) => [{ type: "text", text: { content } }];
  return { title: { title: richText(content.title) }, "LightGym ID": { rich_text: richText(id) } };
}

export async function createNotionPage(token: string, source: string, id: string, content: PageContent) {
  return notion<PageRef>(token, "pages", "POST", {
    parent: { type: "data_source_id", data_source_id: source }, properties: propertiesFor(id, content), markdown: content.markdown,
  });
}

export async function writeNotionPage(token: string, source: string, id: string, content?: PageContent) {
  const page = await findNotionPage(token, source, id);
  const path = page ? "pages/" + databaseId(page.id) : "";
  if (!content) {
    if (page) await notion(token, path, "PATCH", { in_trash: true });
    return;
  }
  if (page) {
    const properties = propertiesFor(id, content);
    await notion(token, path, "PATCH", { properties });
    await notion(token, path + "/markdown", "PATCH", { type: "replace_content", replace_content: { new_str: content.markdown } });
  } else {
    await createNotionPage(token, source, id, content);
  }
}

interface MarkdownPage { markdown: string; truncated?: boolean; unknown_block_ids?: string[]; warnings?: unknown[] }

function completeMarkdown(body: MarkdownPage) {
  if (typeof body.markdown !== "string" || body.truncated || body.unknown_block_ids?.length || body.warnings?.length) {
    throw new Error("incomplete");
  }
  return body.markdown;
}

export async function readNotionMarkdown(token: string, pageId: string) {
  return completeMarkdown(await notion<MarkdownPage>(token, "pages/" + databaseId(pageId) + "/markdown"));
}

// Match the exact previously read body. A concurrent edit must not trigger a
// fallback to unconditional replacement.
export async function updateNotionMarkdown(token: string, pageId: string, before: string, after: string) {
  const result = await notion<MarkdownPage>(token, "pages/" + databaseId(pageId) + "/markdown", "PATCH", {
    type: "update_content", update_content: { content_updates: [{ old_str: before, new_str: after }] },
  });
  return completeMarkdown(result);
}
