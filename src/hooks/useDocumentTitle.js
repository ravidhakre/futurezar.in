import { useEffect } from 'react';

const CANONICAL_ORIGIN = 'https://www.futurezar.ai';

/**
 * Updates document title and optional SEO metadata (meta description, canonical URL,
 * and JSON-LD structured data such as Schema.org JobPosting) cleanly on mount/update,
 * removing route-specific JSON-LD on unmount so other pages never inherit stale schema.
 */
export function useDocumentTitle(title, options = null) {
  const description = options?.description || '';
  const canonicalPath = options?.canonicalPath || '';
  const jsonLdKey = options?.jsonLdKey || '';
  const jsonLdString = options?.jsonLd ? JSON.stringify(options.jsonLd) : '';

  useEffect(() => {
    document.title = title ? `${title} | FutureZar` : 'FutureZar — Training AI for the Real World';
  }, [title]);

  useEffect(() => {
    if (!description) return undefined;
    let meta = document.querySelector('meta[name="description"]');
    const created = !meta;
    const prev = meta ? meta.getAttribute('content') : '';
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'description');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', description);
    return () => {
      if (created && meta?.parentNode) {
        meta.parentNode.removeChild(meta);
      } else if (meta && prev !== null) {
        meta.setAttribute('content', prev);
      }
    };
  }, [description]);

  useEffect(() => {
    if (!canonicalPath) return undefined;
    const href = canonicalPath.startsWith('http')
      ? canonicalPath
      : `${CANONICAL_ORIGIN}${canonicalPath.startsWith('/') ? canonicalPath : `/${canonicalPath}`}`;
    let link = document.querySelector('link[rel="canonical"]');
    const created = !link;
    const prev = link ? link.getAttribute('href') : '';
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', href);
    return () => {
      if (created && link?.parentNode) {
        link.parentNode.removeChild(link);
      } else if (link && prev) {
        link.setAttribute('href', prev);
      }
    };
  }, [canonicalPath]);

  useEffect(() => {
    if (!jsonLdString) return undefined;
    const scriptId = `fz-jsonld-${jsonLdKey || 'route'}`;
    let script = document.getElementById(scriptId);
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.type = 'application/ld+json';
      document.head.appendChild(script);
    }
    script.textContent = jsonLdString;
    return () => {
      const existing = document.getElementById(scriptId);
      if (existing?.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    };
  }, [jsonLdKey, jsonLdString]);
}
