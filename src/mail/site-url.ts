/** The site's public URL (no trailing slash), for links in emails. */
export const siteUrl = () =>
  (process.env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '');
