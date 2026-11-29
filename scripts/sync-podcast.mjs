// Convierte el RSS del podcast (Spotify for Creators) en podcast.generated.json.
// Los navegadores no pueden leer el RSS de anchor.fm (no envía CORS); GitHub Pages sí,
// así que la versión web de la app lee esta copia. El teléfono sigue leyendo el RSS directo.
import fs from "node:fs/promises";
import { XMLParser } from "fast-xml-parser";

const RSS_URL = "https://anchor.fm/s/fab889cc/podcast/rss";
const OUTPUT_FILE = "podcast.generated.json";

const isNode = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value) =>
  typeof value === "string" ? value : isNode(value) && typeof value["#text"] === "string" ? value["#text"] : "";
const asArray = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

// Misma conversión que la app (src/features/podcast/podcast-feed.ts): conserva párrafos y saltos de línea.
function htmlToText(html) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
      if (code.startsWith("#x") || code.startsWith("#X")) return String.fromCodePoint(parseInt(code.slice(2), 16));
      if (code.startsWith("#")) return String.fromCodePoint(parseInt(code.slice(1), 10));
      return ENTITIES[code.toLowerCase()] ?? match;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseDuration(value) {
  if (!value) return null;
  const parts = value.split(":").map(Number);
  if (parts.some((part) => Number.isNaN(part))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function parseFeed(xml) {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", processEntities: true });
  const document = parser.parse(xml);
  const channel = isNode(document.rss) && isNode(document.rss.channel) ? document.rss.channel : null;
  if (!channel) throw new Error("El feed del podcast no tiene un formato válido.");
  const showImage = isNode(channel["itunes:image"]) ? text(channel["itunes:image"]["@_href"]) : "";

  const episodes = [];
  for (const item of asArray(channel.item)) {
    if (!isNode(item) || !isNode(item.enclosure)) continue;
    const audioUrl = text(item.enclosure["@_url"]);
    const title = text(item.title).trim();
    if (!audioUrl || !title) continue;
    const image = isNode(item["itunes:image"]) ? text(item["itunes:image"]["@_href"]) : "";
    episodes.push({
      id: text(item.guid) || audioUrl,
      title,
      publishedAt: new Date(text(item.pubDate)).toISOString(),
      durationSeconds: parseDuration(text(item["itunes:duration"])),
      audioUrl,
      description: htmlToText(text(item.description) || text(item["content:encoded"])),
      imageUrl: image || showImage || null,
      link: text(item.link) || null,
    });
  }
  episodes.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return { title: text(channel.title) || "Hogar 24:15", imageUrl: showImage || null, episodes };
}

async function readPrevious() {
  try {
    return JSON.parse(await fs.readFile(OUTPUT_FILE, "utf8"));
  } catch {
    return null;
  }
}

async function main() {
  const response = await fetch(RSS_URL, {
    headers: { Accept: "application/rss+xml, application/xml" },
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error(`El RSS respondió ${response.status}.`);
  const podcast = parseFeed(await response.text());
  if (podcast.episodes.length === 0) throw new Error("El RSS no trae episodios.");

  // La fecha solo cambia cuando cambian los episodios, para no crear un commit cada día.
  const previous = await readPrevious();
  const unchanged =
    previous &&
    previous.title === podcast.title &&
    previous.imageUrl === podcast.imageUrl &&
    JSON.stringify(previous.episodes) === JSON.stringify(podcast.episodes);
  const updatedAt = unchanged ? previous.updatedAt : new Date().toISOString();

  await fs.writeFile(OUTPUT_FILE, `${JSON.stringify({ title: podcast.title, imageUrl: podcast.imageUrl, updatedAt, episodes: podcast.episodes }, null, 1)}\n`);
  console.log(`${podcast.episodes.length} episodios${unchanged ? " (sin cambios)" : ""}.`);
}

await main();
