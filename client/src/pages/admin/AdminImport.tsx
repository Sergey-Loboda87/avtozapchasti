import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api } from '../../api';
import { useAuth } from '../../store/auth';
import type { ImportLog, ImportReport } from '../../types';
import { formatDateTime, formatFileSize } from '../../utils';

const STATUS_LABEL: Record<string, string> = {
  completed: 'Выполнен',
  failed: 'Ошибка',
  rolled_back: 'Отменён (откат)',
};

const MODE_LABEL: Record<string, string> = {
  dry_run: 'dry run (проверка)',
  apply: 'apply (применение)',
};

function StatusBadge({ status, planned }: { status: string; planned?: boolean }) {
  const cls = status === 'completed' ? (planned ? 'badge--info' : 'badge--ok') : status === 'rolled_back' ? 'badge--warn' : 'badge--err';
  return <span className={`badge ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function AdminImport() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';

  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<'dry_run' | 'apply'>('dry_run');
  const [allowPartial, setAllowPartial] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [logs, setLogs] = useState<ImportLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [downloading, setDownloading] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadLogs = useCallback(async () => {
    try {
      const res = await api.importLogs(20);
      setLogs(res.items);
    } catch {
      /* журнал недоступен — не мешаем основной работе */
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const onFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setFile(f);
    setError(null);
    setReport(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Выберите файл Excel (.xlsx или .xls)');
      return;
    }
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setError('Допустимы только файлы Excel с расширением .xlsx или .xls');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setError('Файл больше 20 МБ — уменьшите его или разбейте импорт на части');
      return;
    }
    if (mode === 'apply') {
      const ok = window.confirm(
        `Применить изменения из файла «${file.name}»?\n\n` +
          (allowPartial
            ? 'Корректные строки будут записаны в каталог, строки с ошибками — пропущены.'
            : 'Если в файле есть ошибки, импорт будет полностью отменён.') +
          '\n\nПродолжить?',
      );
      if (!ok) return;
    }

    setError(null);
    setReport(null);
    setUploading(true);
    setProgress(0);
    setProcessing(false);
    try {
      const res = await api.uploadImport(file, { mode, allowPartial }, (p) => {
        setProgress(p);
        if (p >= 100) setProcessing(true);
      });
      setReport(res);
      void loadLogs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить импорт');
      void loadLogs();
    } finally {
      setUploading(false);
      setProcessing(false);
    }
  };

  const download = async (id: number, format: 'xlsx' | 'csv') => {
    setDownloading(`${id}-${format}`);
    setError(null);
    try {
      await api.downloadReport(id, format);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось скачать отчёт');
    } finally {
      setDownloading(null);
    }
  };

  const openLog = async (id: number) => {
    setError(null);
    try {
      const res = await api.importLog(id);
      setReport(res.report);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить отчёт');
    }
  };

  return (
    <div>
      {!isAdmin && (
        <div className="alert alert--info">
          Загружать файлы и применять импорт может только администратор. Вам доступны просмотр журнала и выгрузка отчётов.
        </div>
      )}

      {isAdmin && (
        <section className="panel">
          <h2>Загрузка прайс-листа</h2>
          <form onSubmit={submit} className="import-form">
            <label className="field">
              <span className="field__label">Файл Excel (.xlsx / .xls, до 20 МБ)</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={onFileChange}
                disabled={uploading}
                className="input input--file"
              />
            </label>
            {file && (
              <div className="hint">
                Выбран файл: <strong>{file.name}</strong> · {formatFileSize(file.size)}
              </div>
            )}

            <fieldset className="import-form__mode" disabled={uploading}>
              <legend className="field__label">Режим обработки</legend>
              <label className="radio">
                <input type="radio" name="mode" checked={mode === 'dry_run'} onChange={() => setMode('dry_run')} />
                <span>
                  <strong>dry run</strong> — проверить файл и показать отчёт без записи в каталог
                </span>
              </label>
              <label className="radio">
                <input type="radio" name="mode" checked={mode === 'apply'} onChange={() => setMode('apply')} />
                <span>
                  <strong>apply</strong> — записать изменения в каталог (в одной транзакции)
                </span>
              </label>
              {mode === 'apply' && (
                <label className="checkbox" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} />
                  <span>Импортировать корректные строки, даже если в других строках есть ошибки (по умолчанию — полный откат)</span>
                </label>
              )}
            </fieldset>

            <div className="import-form__actions">
              <button type="submit" className={`btn ${mode === 'apply' ? 'btn--danger' : 'btn--primary'}`} disabled={uploading || !file}>
                {uploading
                  ? processing
                    ? 'Обработка на сервере…'
                    : `Загрузка… ${progress}%`
                  : mode === 'apply'
                    ? 'Применить импорт'
                    : 'Запустить проверку (dry run)'}
              </button>
            </div>

            {uploading && (
              <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={processing ? undefined : progress}>
                <div className={`progress__bar${processing ? ' progress__bar--indeterminate' : ''}`} style={processing ? undefined : { width: `${progress}%` }} />
              </div>
            )}
            {uploading && processing && <div className="hint">Файл загружен, сервер проверяет строки и формирует отчёт…</div>}
          </form>
        </section>
      )}

      {error && (
        <div className="alert alert--error" role="alert">
          {error}
        </div>
      )}

      {report && <ReportView report={report} onDownload={download} downloading={downloading} />}

      <section className="panel">
        <h2>Журнал импортов</h2>
        {logsLoading ? (
          <div className="loading">Загрузка журнала…</div>
        ) : logs.length === 0 ? (
          <p className="muted">Импортов ещё не было.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>№</th>
                  <th>Дата</th>
                  <th>Файл</th>
                  <th>Режим</th>
                  <th>Статус</th>
                  <th>Строк</th>
                  <th>Создано</th>
                  <th>Обновлено</th>
                  <th>Ошибок</th>
                  <th>Длит.</th>
                  <th>Действия</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td>{l.id}</td>
                    <td>{formatDateTime(l.createdAt)}</td>
                    <td className="cell-file" title={l.fileName}>
                      {l.fileName}
                    </td>
                    <td>{MODE_LABEL[l.mode] ?? l.mode}</td>
                    <td>
                      <StatusBadge status={l.status} planned={l.mode === 'dry_run'} />
                    </td>
                    <td>{l.totalRows}</td>
                    <td>{l.createdCount}</td>
                    <td>{l.updatedCount}</td>
                    <td>{l.errorCount}</td>
                    <td>{(l.durationMs / 1000).toFixed(1)} с</td>
                    <td className="cell-actions">
                      <button type="button" className="btn btn--ghost btn--xs" onClick={() => openLog(l.id)}>
                        Открыть
                      </button>
                      <button type="button" className="btn btn--ghost btn--xs" onClick={() => download(l.id, 'xlsx')} disabled={downloading === `${l.id}-xlsx`}>
                        XLSX
                      </button>
                      <button type="button" className="btn btn--ghost btn--xs" onClick={() => download(l.id, 'csv')} disabled={downloading === `${l.id}-csv`}>
                        CSV
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function ReportView({
  report,
  onDownload,
  downloading,
}: {
  report: ImportReport;
  onDownload: (id: number, format: 'xlsx' | 'csv') => void;
  downloading: string | null;
}) {
  const t = report.totals;
  const planned = !!report.planned;
  const alertClass =
    report.status === 'completed' ? (planned ? 'alert--info' : 'alert--success') : report.status === 'rolled_back' ? 'alert--warn' : 'alert--error';
  const title =
    report.status === 'completed'
      ? planned
        ? `Пробный прогон завершён — изменения НЕ записаны${report.id ? ` (отчёт №${report.id})` : ''}`
        : `Импорт выполнен${report.id ? ` (отчёт №${report.id})` : ''}`
      : report.status === 'rolled_back'
        ? 'Импорт отменён, изменения не применены'
        : 'Ошибка импорта';

  return (
    <section className="panel report">
      <div className={`alert ${alertClass}`}>
        <strong>{title}</strong>
        <div>
          Файл: {report.fileName} · режим: {MODE_LABEL[report.mode]} · длительность: {(report.durationMs / 1000).toFixed(2)} с
        </div>
        {report.message && <div className="alert__note">{report.message}</div>}
        {(report.notes ?? []).map((n, i) => (
          <div key={i} className="alert__note">
            ℹ {n}
          </div>
        ))}
      </div>

      <div className="stat-grid">
        <div className="stat">
          <div className="stat__value">{t.rows}</div>
          <div className="stat__label">Всего строк</div>
        </div>
        <div className="stat">
          <div className="stat__value stat__value--ok">{t.valid}</div>
          <div className="stat__label">Корректных строк</div>
        </div>
        <div className="stat">
          <div className={`stat__value${t.invalid ? ' stat__value--err' : ''}`}>{t.invalid}</div>
          <div className="stat__label">Строк с ошибками</div>
        </div>
        <div className="stat">
          <div className={`stat__value${t.warnings ? ' stat__value--warn' : ''}`}>{t.warnings ?? 0}</div>
          <div className="stat__label">Предупреждений</div>
        </div>
        <div className="stat">
          <div className="stat__value stat__value--ok">{t.created}</div>
          <div className="stat__label">{planned ? 'Будет создано' : 'Создано позиций'}</div>
        </div>
        <div className="stat">
          <div className="stat__value stat__value--info">{t.updated}</div>
          <div className="stat__label">{planned ? 'Будет обновлено' : 'Обновлено позиций'}</div>
        </div>
        <div className="stat">
          <div className={`stat__value${t.conflicts ? ' stat__value--warn' : ''}`}>{t.conflicts}</div>
          <div className="stat__label">Конфликтов (дублей)</div>
        </div>
      </div>

      {report.id && (
        <div className="report__downloads">
          <span className="muted">Выгрузить отчёт:</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => onDownload(report.id!, 'xlsx')} disabled={downloading === `${report.id}-xlsx`}>
            Excel (.xlsx)
          </button>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => onDownload(report.id!, 'csv')} disabled={downloading === `${report.id}-csv`}>
            CSV
          </button>
        </div>
      )}

      {report.errors.length > 0 && (
        <>
          <h3 className="subhead">Ошибки ({report.errors.length})</h3>
          <div className="table-wrap table-wrap--scroll">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th>Строка</th>
                  <th>Поле</th>
                  <th>Код</th>
                  <th>Причина</th>
                  <th>Значение</th>
                </tr>
              </thead>
              <tbody>
                {report.errors.map((e, i) => (
                  <tr key={i}>
                    <td>{e.row ?? '—'}</td>
                    <td>{e.field ?? '—'}</td>
                    <td>
                      <code>{e.code}</code>
                    </td>
                    <td>{e.message}</td>
                    <td className="cell-value">{e.value ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {(report.warnings ?? []).length > 0 && (
        <>
          <h3 className="subhead">Предупреждения ({report.warnings!.length})</h3>
          <div className="table-wrap table-wrap--scroll">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th>Строка</th>
                  <th>Поле</th>
                  <th>Код</th>
                  <th>Предупреждение</th>
                  <th>Значение</th>
                </tr>
              </thead>
              <tbody>
                {report.warnings!.map((w, i) => (
                  <tr key={i}>
                    <td>{w.row ?? '—'}</td>
                    <td>{w.field ?? '—'}</td>
                    <td>
                      <code>{w.code}</code>
                    </td>
                    <td>{w.message}</td>
                    <td className="cell-value">{w.value ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {report.conflicts.length > 0 && (
        <>
          <h3 className="subhead">Конфликты — дубли артикулов ({report.conflicts.length})</h3>
          <div className="table-wrap table-wrap--scroll">
            <table className="table table--compact">
              <thead>
                <tr>
                  <th>Артикул</th>
                  <th>Строки в файле</th>
                  <th>Использована строка</th>
                  <th>Комментарий</th>
                </tr>
              </thead>
              <tbody>
                {report.conflicts.map((c, i) => (
                  <tr key={i}>
                    <td>
                      <strong>{c.article}</strong>
                    </td>
                    <td>{c.rows.join(', ')}</td>
                    <td>{c.usedRow}</td>
                    <td>{c.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {report.errors.length === 0 && report.conflicts.length === 0 && (report.warnings ?? []).length === 0 && report.status !== 'failed' && (
        <p className="muted" style={{ marginTop: 12 }}>
          Ошибок и конфликтов не обнаружено.
        </p>
      )}
    </section>
  );
}
