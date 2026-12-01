// Analytics page data and the Excel export.
import { WorkError } from '../errors.js';
import { missionAnalytics } from '../domain/analytics.js';
import { analyticsExporter } from '../domain/analytics-export.js';

async function report(ctx) {
  const { roleStore } = ctx.services;
  const reach = await roleStore.requireCapability(ctx.call, ctx.session.id, 'analytics.view',
    'Only Team Leads and Admins can view or export analytics.');
  return missionAnalytics(ctx.call, roleStore, ctx.session.id, ctx.search.get('project'), reach);
}

export function analyticsRoutes(router) {
  router.add('GET', 'analytics', async (ctx) => {
    const { missions, ...summary } = await report(ctx);
    return summary;
  });

  router.add('GET', 'analytics/export', async (ctx) => {
    const format = ctx.search.get('format');
    const exporter = analyticsExporter(format);
    if (!exporter) throw new WorkError(400, 'Choose Excel (.xlsx) or Excel 97–2003 (.xls).');
    const data = await report(ctx);
    const contents = exporter.write(data);
    ctx.response.writeHead(200, {
      'Content-Type': exporter.type,
      'Content-Disposition': `attachment; filename="taigaya-analytics-${data.asOf}.${format}"`,
      'Content-Length': contents.length,
    });
    ctx.response.end(contents);
  });
}
