import XLSX from '../../vendor/sheetjs-0.20.3.cjs';

const formats = new Map([
  ['xlsx', { bookType: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxRows: 1_048_576 }],
  ['xls', { bookType: 'biff8', type: 'application/vnd.ms-excel', maxRows: 65_536 }],
]);

function excelDate(date) {
  if (!date) return null;
  // Excel dates are calendar days. Build the Date at local midnight to preserve the Taiga date.
  return new Date(`${date}T00:00:00`);
}

export function analyticsExporter(extension) {
  const format = formats.get(extension);
  if (!format) return null;
  return {
    type: format.type,
    write(report) {
      const book = XLSX.utils.book_new();
      function add(name, headings, rows, widths) {
        const limit = format.maxRows - 1;
        for (let offset = 0; offset === 0 || offset < rows.length; offset += limit) {
          const sheet = XLSX.utils.aoa_to_sheet([headings, ...rows.slice(offset, offset + limit)], { dateNF: 'yyyy-mm-dd' });
          sheet['!cols'] = widths.map((wch) => ({ wch }));
          XLSX.utils.book_append_sheet(book, sheet, offset ? `${name} ${1 + offset / limit}` : name);
        }
      }
      const { asOf, selected, summary, progress, statuses, teams, missions, team } = report;
      add('Summary', ['Metric', 'Value'], [
        ['Report date', excelDate(asOf)], ['Team scope', team ?? 'All teams'],
        ['Project filter', selected?.name ?? 'All accessible projects'],
        ['Projects', progress.length], ['Total missions', summary.total], ['Open missions', summary.open],
        ['Completed missions', summary.completed], ['Overdue missions', summary.overdue],
      ], [26, 40]);
      const breakdown = ['Total missions', 'Open', 'Completed', 'Overdue'];
      const counts = ({ total, open, completed, overdue }) => [total, open, completed, overdue];
      add('Projects', ['Project', 'Project ID', ...breakdown],
        progress.map((row) => [row.name, row.id, ...counts(row)]), [36, 12, 17, 12, 12, 12]);
      add('Statuses', ['Status', 'Total missions'], statuses.map((row) => [row.name, row.total]), [24, 17]);
      add('Teams', ['Primary assignee team', ...breakdown], teams.map((row) => [row.name, ...counts(row)]),
        [26, 17, 12, 12, 12]);
      add('Missions', ['Project', 'Project ID', 'Mission #', 'Title', 'Status', 'Primary assignee', 'Team',
        'Due date', 'Completed', 'Overdue', 'Blocked'], missions.map((mission) => [
        mission.project, mission.projectId, mission.ref, mission.title, mission.status, mission.assignee,
        mission.team, excelDate(mission.dueDate), mission.completed, mission.overdue, mission.blocked,
      ]), [34, 12, 12, 55, 23, 26, 17, 14, 13, 13, 13]);
      return XLSX.write(book, { bookType: format.bookType, type: 'buffer', cellStyles: true, compression: true });
    },
  };
}
