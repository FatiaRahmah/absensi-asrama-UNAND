import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api.js';
import { Empty, ErrorBox, ExportPreviewModal, Loading, PageHeader, useFetch } from '../../components/ui.jsx';
import { fmtDate, monthEnd, monthStart } from '../../utils.js';

export default function FasilRekap() {
  const navigate = useNavigate();
  const [showExportPreview, setShowExportPreview] = useState(false);
  const [filter, setFilter] = useState({ from: monthStart(), to: monthEnd(), sesi: '' });
  const { data, loading, error, reload } = useFetch(() => api.get('/rekap', filter), [filter.from, filter.to, filter.sesi]);
  const [search, setSearch] = useState('');
  const rows = (data?.rows || []).filter(r => `${r.nama} ${r.key}`.toLowerCase().includes(search.trim().toLowerCase()));

  const fileName = `rekap-binaan_${filter.from}_${filter.to}.xlsx`;

  const open = nim => navigate(`/fasil/rekap/${nim}?bulan=${filter.from.slice(0, 7)}`);

  return (
    <>
      <PageHeader title="Rekap Binaan" subtitle="Rekap kehadiran penghuni binaan Anda. Klik baris untuk melihat kalender penghuni.">
        <button className="btn btn-outline" disabled={!rows.length} onClick={() => setShowExportPreview(true)}>📥 Ekspor Excel</button>
      </PageHeader>

      <div className="card filter-bar">
        <label className="form-group"><span className="form-label">Cari penghuni (nama / NIM)</span>
          <input className="form-input" value={search} placeholder="Ketik kata kunci..." onChange={e => setSearch(e.target.value)} /></label>
        <label className="form-group"><span className="form-label">Dari</span>
          <input type="date" className="form-input" value={filter.from} max={filter.to} onChange={e => setFilter({ ...filter, from: e.target.value })} /></label>
        <label className="form-group"><span className="form-label">Sampai</span>
          <input type="date" className="form-input" value={filter.to} min={filter.from} onChange={e => setFilter({ ...filter, to: e.target.value })} /></label>
        <label className="form-group"><span className="form-label">Sesi</span>
          <select className="form-select" value={filter.sesi} onChange={e => setFilter({ ...filter, sesi: e.target.value })}>
            <option value="">Semua sesi</option><option value="subuh">Subuh</option><option value="malam">Malam</option>
          </select></label>
        <button className="btn btn-outline" onClick={() => setFilter({ from: monthStart(), to: monthEnd(), sesi: '' })}>Bulan ini</button>
      </div>

      <div className="card">
        <p className="muted small">Periode {fmtDate(filter.from)} – {fmtDate(filter.to)}</p>
        {loading && !data ? <Loading /> : error ? <ErrorBox message={error} onRetry={reload} /> :
          !rows.length ? <Empty>{search ? 'Tidak ada penghuni yang cocok dengan kata kunci.' : 'Anda belum memiliki penghuni binaan.'}</Empty> : (
            <div className="table-wrap">
              <table className="table clickable">
                <thead><tr><th>Nama</th><th>NIM</th><th className="num">Hadir</th><th className="num">Izin</th><th className="num">Alpa</th><th className="num">% Hadir</th></tr></thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.key} onClick={() => open(r.key)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && open(r.key)}>
                      <td><strong>{r.nama}</strong></td>
                      <td>{r.key}</td>
                      <td className="num c-green">{r.hadir}</td>
                      <td className="num c-amber">{r.izin}</td>
                      <td className="num c-red">{r.alpa}</td>
                      <td className="num"><span className={`pct ${r.persen >= 85 ? 'ok' : 'low'}`}>{r.persen}%</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
      {showExportPreview && (
        <ExportPreviewModal
          title="Pratinjau rekap binaan"
          description={`Periode ${fmtDate(filter.from)} – ${fmtDate(filter.to)}${filter.sesi ? ` • Sesi ${filter.sesi}` : ' • Semua sesi'}.`}
          fileName={fileName}
          columns={['Nama', 'NIM', 'Jumlah Hadir (termasuk terlambat)', 'Izin', 'Alpa', 'Persentase Hadir (%)']}
          rows={rows.map(r => [r.nama, r.key, r.hadir, r.izin, r.alpa, `${r.persen}%`])}
          totalRows={rows.length}
          onClose={() => setShowExportPreview(false)}
          onDownload={() => api.download('/rekap/export', { ...filter, q: search }, fileName)}
        />
      )}
    </>
  );
}
