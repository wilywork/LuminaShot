import { t } from "../i18n";
const MAX_CACHED_IMAGES = 4;

const cache = new Map<string, Promise<HTMLImageElement>>();

function loadImageElement(sourceUrl: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();

    if (!sourceUrl.startsWith("data:")) {
      image.crossOrigin = "anonymous";
    }

    image.onload = () => {
      // `onload` only means "bytes loaded"; decode() guarantees the bitmap is
      // rasterized, so the first paint after a window.show() is instant.
      if (typeof image.decode === "function") {
        image.decode().then(
          () => resolve(image),
          () => resolve(image),
        );
        return;
      }

      resolve(image);
    };
    image.onerror = () => reject(new Error(t("Nao foi possivel abrir a imagem.")));
    image.src = sourceUrl;
  });
}

/**
 * Loads and decodes an image once per URL, sharing the decoded element across
 * callers. Screenshots are multi-megabyte PNGs, so re-decoding them for every
 * crop/render burns hundreds of milliseconds.
 */
export function loadImageCached(sourceUrl: string): Promise<HTMLImageElement> {
  const cached = cache.get(sourceUrl);

  if (cached) {
    return cached;
  }

  const pending = loadImageElement(sourceUrl).catch((error) => {
    cache.delete(sourceUrl);
    throw error;
  });

  cache.set(sourceUrl, pending);

  while (cache.size > MAX_CACHED_IMAGES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cache.delete(oldestKey);
  }

  return pending;
}
