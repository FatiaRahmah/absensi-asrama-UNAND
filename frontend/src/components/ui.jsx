import { createContext, useCallback, useContext, useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { STATUS_LABEL } from '../utils.js';

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, type = 'success') => {
    const id = Math.random();
    setItems(list => [...list, { id, message, type }]);
    setTimeout(() => setItems(list => list.filter(i => i.id !== id)), 4000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map(i => <div key={i.id} className={`toast ${i.type}`}>{i.message}</div>)}
      </div>
    </ToastContext.Provider>
  );
}

export function Modal({ title, onClose, children, wide }) {
  const titleId = useId();
  useEffect(() => {
    const onKey = e => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-head">
          <div className="modal-heading">
            <span className="modal-brand-mark" aria-hidden="true">A</span>
            <div><span className="modal-eyebrow">PORTAL ASRAMA</span><h3 id={titleId}>{title}</h3></div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Tutup">✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body
  );
}

export function ExportPreviewModal({ title, description, fileName, columns, rows, totalRows, onClose, onDownload }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const previewRows = rows.slice(0, 8);

  const download = async () => {
    setBusy(true);
    try {
      await onDownload();
      onClose();
    } catch (err) {
      setBusy(false);
      toast(err.message || 'Gagal mengunduh berkas Excel.', 'error');
    }
  };

  return (
    <Modal title={title} onClose={onClose} wide>
      <div className="export-preview">
        <div className="export-preview-summary">
          <div><span className="muted small">Nama berkas</span><strong>{fileName}</strong></div>
          <span className="export-preview-count">{totalRows} baris</span>
        </div>
        <p className="muted small export-preview-description">{description}</p>
        {!previewRows.length ? <Empty>Tidak ada data untuk ditampilkan.</Empty> : (
          <div className="table-wrap export-preview-table-wrap">
            <table className="table export-preview-table">
              <thead><tr>{columns.map(column => <th key={column}>{column}</th>)}</tr></thead>
              <tbody>
                {previewRows.map((row, index) => (
                  <tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell ?? '-'}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {totalRows > previewRows.length && (
          <p className="export-preview-footnote">Menampilkan {previewRows.length} dari {totalRows} baris. File unduhan mengikuti filter yang sedang digunakan.</p>
        )}
        <div className="btn-row export-preview-actions">
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={busy}>Kembali</button>
          <button type="button" className="btn btn-primary" onClick={download} disabled={busy || !totalRows}>
            {busy ? 'Menyiapkan file...' : 'Unduh Excel'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function StatusPill({ status }) {
  return <span className={`pill ${status}`}>{STATUS_LABEL[status] || status}</span>;
}

export function StatCard({ label, value, hint, tone }) {
  return (
    <div className={`stat-card ${tone || ''}`}>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function ProgressBar({ value, tone }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className={`progress-fill ${tone || ''}`} style={{ width: `${Math.min(100, value)}%` }} />
    </div>
  );
}

export function Loading({ text = 'Memuat data...' }) {
  return <div className="loading"><span className="spinner" />{text}</div>;
}

export function ErrorBox({ message, onRetry }) {
  return (
    <div className="error-box">
      <span>{message}</span>
      {onRetry && <button className="btn btn-outline btn-sm" onClick={onRetry}>Coba lagi</button>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function PageHeader({ title, subtitle, children }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

/** Hook sederhana: ambil data dari API dan muat ulang saat dependensi berubah. */
export function useFetch(loader, deps) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: '' }));
    loader()
      .then(data => alive && setState({ data, loading: false, error: '' }))
      .catch(err => alive && setState({ data: null, loading: false, error: err.message }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick(t => t + 1) };
}

export function AuthImage({ src, alt, className, onClick }) {
  const [blobUrl, setBlobUrl] = useState('');
  useEffect(() => {
    if (!src) return undefined;
    let active = true;
    let createdUrl = '';
    api.fetchBlobUrl(src)
      .then(url => {
        if (active) { createdUrl = url; setBlobUrl(url); }
        else URL.revokeObjectURL(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [src]);
  if (!blobUrl) return <span className="muted small">Memuat...</span>;
  return <img src={blobUrl} alt={alt} className={className} onClick={onClick} />;
}

export function AuthFileLink({ href, children, className = 'link small' }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const open = async e => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const url = await api.fetchBlobUrl(href);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      toast(err.message || 'Gagal membuka berkas.', 'error');
    } finally {
      setBusy(false);
    }
  };
  return <a href={href} className={className} onClick={open}>{busy ? 'Membuka...' : children}</a>;
}
