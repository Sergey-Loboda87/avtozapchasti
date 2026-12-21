import * as XLSX from 'xlsx';
import type { ImportReport } from '../types.js';

const STATUS_LABEL: Record<ImportReport['status'], string> = {
  completed: 'Выполнен',
  failed: 'Ошибка',
  rolled_back: 'Отменён (откат)',
};

function summaryRows(r: ImportReport): [string, string | number][] {
  return [
    ['Отчёт об импорте', ''],
    ['ID импорта', r.id ?? ''],
    ['Файл', r.fileName],
    ['Режим', r.mode === 'dry_run' ? 'dry run (пробный прогон)' : 'apply (применение)'],
    ['Статус', STATUS_LABEL[r.status] ?? r.status],
    ['Сообщение', r.message ?? ''],
    ['Начало', r.startedAt],
    ['Окончание', r.finishedAt],
    ['Длительность, мс', r.durationMs],
    ['Всего строк с данными', r.totals.rows],
    ['Корректных строк', r.totals.valid],
    ['Строк с ошибками', r.totals.invalid],
    ['Пропущено строк (ошибки и перекрытые дубли)', r.totals.skipped],
    [r.planned ? 'Будет создано' : 'Создано позиций', r.totals.created],
    [r.planned ? 'Будет обновлено' : 'Обновлено позиций', r.totals.updated],
    ['Конфликтов (дублей артикула)', r.totals.conflicts],
    ['Ошибок всего', r.totals.errors],
    ['Предупреждений всего', r.totals.warnings ?? 0],
    ...((r.notes ?? []).length ? ([['Примечания', (r.notes ?? []).join(' ')] as [string, string]]) : []),
  ];
}

export function buildReportWorkbook(r: ImportReport): Buffer {
  const wb = XLSX.utils.book_new();

  const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows(r));
  wsSummary['!cols'] = [{ wch: 44 }, { wch: 70 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Сводка');

  const errors = [
    ['Номер строки', 'Поле', 'Код', 'Причина', 'Значение'],
    ...r.errors.map((e) => [e.row ?? '—', e.field ?? '', e.code, e.message, e.value ?? '']),
  ];
  const wsErrors = XLSX.utils.aoa_to_sheet(errors);
  wsErrors['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 20 }, { wch: 70 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wsErrors, 'Ошибки');

  const warnings = [
    ['Номер строки', 'Поле', 'Код', 'Предупреждение', 'Значение'],
    ...(r.warnings ?? []).map((e) => [e.row ?? '—', e.field ?? '', e.code, e.message, e.value ?? '']),
  ];
  const wsWarnings = XLSX.utils.aoa_to_sheet(warnings);
  wsWarnings['!cols'] = [{ wch: 12 }, { wch: 16 }, { wch: 22 }, { wch: 70 }, { wch: 30 }];
  XLSX.utils.book_append_sheet(wb, wsWarnings, 'Предупреждения');

  const conflicts = [
    ['Артикул', 'Строки в файле', 'Использована строка', 'Комментарий'],
    ...r.conflicts.map((c) => [c.article, c.rows.join(', '), c.usedRow, c.message]),
  ];
  const wsConflicts = XLSX.utils.aoa_to_sheet(conflicts);
  wsConflicts['!cols'] = [{ wch: 24 }, { wch: 24 }, { wch: 18 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, wsConflicts, 'Конфликты');

  const out = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  return out;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV с разделителем ";" и BOM — корректно открывается в русском Excel. */
export function buildReportCsv(r: ImportReport): string {
  const lines: string[] = [];
  lines.push(['Тип записи', 'Раздел / строка', 'Поле', 'Код / значение', 'Описание'].map(csvCell).join(';'));
  for (const [k, v] of summaryRows(r)) {
    lines.push(['Сводка', k, '', v, ''].map(csvCell).join(';'));
  }
  for (const e of r.errors) {
    lines.push(['Ошибка', e.row ?? '—', e.field ?? '', e.code, `${e.message}${e.value ? ` (значение: ${e.value})` : ''}`].map(csvCell).join(';'));
  }
  for (const w of r.warnings ?? []) {
    lines.push(['Предупреждение', w.row ?? '—', w.field ?? '', w.code, `${w.message}${w.value ? ` (значение: ${w.value})` : ''}`].map(csvCell).join(';'));
  }
  for (const n of r.notes ?? []) {
    lines.push(['Примечание', '', '', '', n].map(csvCell).join(';'));
  }
  for (const c of r.conflicts) {
    lines.push(['Конфликт', c.rows.join(', '), 'article', c.article, c.message].map(csvCell).join(';'));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function reportFileName(r: ImportReport, ext: 'xlsx' | 'csv'): string {
  const stamp = (r.finishedAt || new Date().toISOString()).replace(/[:.]/g, '-').slice(0, 19);
  const base = r.fileName.replace(/\.(xlsx|xls)$/i, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'report';
  return `import-report-${r.id ?? 'new'}-${base}-${stamp}.${ext}`;
}
