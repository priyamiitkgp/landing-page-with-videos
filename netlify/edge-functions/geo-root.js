/**
 * Netlify Edge Function: geo-root
 * Enforces server-side Geo-IP pricing on the root landing page (`/`).
 * - India (IN) -> INR ₹1,999 (FreshLearn Course/40017) unless ?market=global is requested for preview
 * - Outside India (!= IN) -> USD $99 (FreshLearn Course/42672), with all INR prices and 40017 stripped at the edge
 */

const GLOBAL_ALIASES = new Set(['global', 'international', 'intl', 'usd']);

export default async (request, context) => {
  const response = await context.next();
  const contentType = response.headers.get('content-type') || '';

  if (!contentType.includes('text/html')) {
    return response;
  }

  const url = new URL(request.url);
  const requestedMarket = (url.searchParams.get('market') || '').toLowerCase();
  const country = (context.geo?.country?.code || '').toUpperCase();

  // Only allow India pricing when IP is genuinely IN and ?market=global wasn't explicitly requested
  const isGlobal = GLOBAL_ALIASES.has(requestedMarket) || country !== 'IN';
  const market = isGlobal ? 'global' : 'in';

  let html = await response.text();

  // Inject server-verified market before any page script runs
  const geoScript = `<script>window.__BWP_MARKET__="${market}";window.__BWP_COUNTRY__="${country || 'UNKNOWN'}";</script>`;
  html = html.replace('<head>', `<head>\n  ${geoScript}`);

  // For non-India visitors, strip INR prices and the 40017 checkout URL completely at the edge
  if (isGlobal) {
    html = html
      .replaceAll('https://inspireai.freshlearn.com/checkout/Course/40017', 'https://inspireai.freshlearn.com/checkout/Course/42672')
      .replaceAll('₹11,999', '$299')
      .replaceAll('₹5,000', '$125')
      .replaceAll('₹4,499', '$149')
      .replaceAll('₹2,999', '$75')
      .replaceAll('₹2,500', '$50')
      .replaceAll('₹2,000', '$50')
      .replaceAll('₹1,999', '$99');
  }

  const headers = new Headers(response.headers);
  headers.set('cache-control', 'private, no-store, must-revalidate');
  headers.set('x-bwp-market', market);

  return new Response(html, {
    status: response.status,
    headers
  });
};
