import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import LineChart from '../../components/LineChart.jsx';
import { Empty, ErrorBox, Loading, PageHeader, ProgressBar, StatCard, useFetch } from '../../components/ui.jsx';
import { fmtDate, fmtMinutes, fmtShort } from '../../utils.js';

function SessionCard({ title, data }) {
  return (
    <div className="card">
      <div className="card-head"><h3>Sesi {title}</h3><span className="big-percent sm">{data.persen}%</span></div>
      <ProgressBar value={data.persen} tone={data.persen >= 85 ? 'green' : 'amber'} />
      <div className="mini-stats four">
        <div><b className="c-green">{data.hadir}</b><span>Hadir</span></div>
        <div><b className="c-amber">{data.izin}</b><span>Izin</span></div>
        <div><b className="c-red">{data.alpa}</b><span>Alpa</span></div>
        <div><b>{data.belum}</b><span>Belum</span></div>
      </div>
      <div className="muted small">Dari {data.total} penghuni aktif • {data.total ? Math.round((data.izin / data.total) * 100) : 0}% izin • {data.total ? Math.round((data.alpa / data.total) * 100) : 0}% alpa</div>
    </div>
  );
}

const LEVEL_LABEL = { mendesak: 'Mendesak', 'hari-ini': 'Hari ini', perhatian: 'Perhatian' };

function buildAlerts(t, today) {
  const alerts = [];
  t.alpaBeruntun.forEach(p => alerts.push({
    key: `beruntun-${p.nim}`, level: 'mendesak',
    title: `${p.nama} alpa ${p.sesi} sesi berturut-turut`,
    detail: `Tidak presensi sejak ${fmtShort(p.sejak)}. ${p.fasil ? `Binaan ${p.fasil}` : 'Belum punya fasil'}${p.gedung ? `, ${p.gedung} / ${p.no_kamar}` : ''}.`
  }));
  t.izinTertunda.forEach(i => alerts.push({
    key: `izin-${i.id}`, level: 'mendesak',
    title: `Izin ${i.nama} menunggu ${i.hari} hari`,
    detail: `Pengajuan untuk ${fmtShort(i.tanggal)} belum diproses${i.fasil ? ` oleh ${i.fasil}` : ' (belum ada fasil)'}.`
  }));
  t.alpaHariIni.forEach(s => alerts.push({
    key: `hari-ini-${s.sesi}`, level: 'hari-ini',
    title: `${s.jumlah} penghuni alpa sesi ${s.label}`,
    detail: `Ditandai otomatis setelah sesi ditutup ${s.ditutup.replace(':', '.')}.`,
    link: { label: 'Lihat detail', to: `/admin/riwayat?tab=riwayat&from=${today}&to=${today}&sesi=${s.sesi}&status=alpa` }
  }));
  return alerts;
}

function AlertCard({ alert }) {
  return (
    <li className={`alert-item ${alert.level}`}>
      <div className="alert-level">{LEVEL_LABEL[alert.level]}</div>
      <div className="alert-title">{alert.title}</div>
      <div className="alert-detail">{alert.detail}</div>
      {alert.link && <Link className="btn btn-outline btn-sm" to={alert.link.to}>{alert.link.label}</Link>}
    </li>
  );
}

const SESI_COLS = [['subuh', 'Subuh'], ['malam', 'Malam']];
const COUNT_COLS = [['hadir', 'Hadir', 'c-green'], ['izin', 'Izin', 'c-amber'], ['alpa', 'Alpa', 'c-red'], ['belum', 'Belum', '']];

function RekapGedung({ rows, dibuka }) {
  const total = { penghuni: 0 };
  SESI_COLS.forEach(([k]) => {
    total[k] = {};
    COUNT_COLS.forEach(([c]) => { total[k][c] = rows.reduce((sum, r) => sum + r[k][c], 0); });
  });
  rows.forEach(r => { total.penghuni += r.penghuni; });

  const cells = (counts, k) => COUNT_COLS.map(([c, , tone], i) => {
    const sep = i === 0 ? 'sep' : '';
    if (!dibuka[k]) return <td key={c} className={`num muted ${sep}`}>–</td>;
    const v = counts[c];
    return <td key={c} className={`num ${sep} ${v ? `${tone} strong` : 'muted'}`}>{v}</td>;
  });

  return (
    <section className="card">
      <div className="card-head">
        <h3>Rekap per Gedung Hari Ini</h3>
        <span className="muted small">Jumlah penghuni per status untuk tiap sesi</span>
      </div>
      {!rows.length ? <Empty>Belum ada gedung.</Empty> : (
        <div className="table-wrap">
          <table className="table rekap-gedung">
            <thead>
              <tr>
                <th rowSpan={2}>Gedung</th>
                <th rowSpan={2} className="num">Penghuni</th>
                {SESI_COLS.map(([k, label]) => (
                  <th key={k} colSpan={COUNT_COLS.length} className="group-th sep">
                    Sesi {label}{!dibuka[k] && <span className="muted"> · belum dibuka</span>}
                  </th>
                ))}
              </tr>
              <tr>
                {SESI_COLS.map(([k]) => COUNT_COLS.map(([c, label], i) => (
                  <th key={`${k}-${c}`} className={`num ${i === 0 ? 'sep' : ''}`}>{label}</th>
                )))}
              </tr>
            </thead>
            <tbody>
              {rows.map(g => (
                <tr key={g.id} className={g.penghuni ? '' : 'muted-row'}>
                  <td><strong>{g.nama}</strong></td>
                  <td className="num">{g.penghuni}</td>
                  {SESI_COLS.map(([k]) => cells(g[k], k))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{total.penghuni}</td>
                {SESI_COLS.map(([k]) => cells(total[k], k))}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

function SessionCell({ sesi, binaan }) {
  if (!sesi.dibuka) return <span className="muted small">belum dibuka</span>;
  return <span><b>{sesi.hadir}/{binaan}</b> hadir</span>;
}

function KepatuhanFasil({ data }) {
  const { daftar, beban, from, to } = data;
  return (
    <section className="card" id="kepatuhan-fasil">
      <div className="card-head">
        <h3>Kepatuhan per Fasilitator</h3>
        <span className="muted small">7 hari terakhir · {fmtShort(from)} – {fmtShort(to)}</span>
      </div>
      {!daftar.length ? <Empty>Belum ada fasilitator aktif.</Empty> : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Fasilitator</th><th>Binaan</th><th>Subuh hari ini</th><th>Malam</th><th>Kehadiran 7 hari</th><th>Alpa beruntun</th><th /></tr>
            </thead>
            <tbody>
              {daftar.map(f => (
                <tr key={f.nim}>
                  <td><strong>{f.nama}</strong><div className="muted small">{f.gedung || 'Belum ditempatkan'}</div></td>
                  <td><b>{f.binaan}</b> orang</td>
                  <td><SessionCell sesi={f.subuh} binaan={f.binaan} /></td>
                  <td><SessionCell sesi={f.malam} binaan={f.binaan} /></td>
                  <td>
                    {!f.tercatat7 ? <span className="muted small">Belum ada data</span> : (
                      <div className="compliance-bar">
                        <ProgressBar value={f.persen7} tone={f.persen7 >= 85 ? 'green' : f.persen7 >= 50 ? 'amber' : 'red'} />
                        <b>{Math.round(f.persen7)}%</b>
                      </div>
                    )}
                  </td>
                  <td>
                    {f.beruntunOrang
                      ? <span className="pill alpa">{f.beruntunMaks} sesi ({f.beruntunOrang} orang)</span>
                      : <span className="pill hadir">Aman</span>}
                  </td>
                  <td className="num">
                    <Link className="link small" to={`/admin/riwayat?tab=rekap&mode=penghuni&fasil_id=${f.nim}&from=${from}&to=${to}`}>Lihat binaan →</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {beban && (
        <div className="note-box">
          {beban.selisih > 0
            ? <>Beban binaan: <strong>{beban.terbanyak.nama} {beban.terbanyak.binaan}</strong> vs <strong>{beban.tersedikit.nama} {beban.tersedikit.binaan}</strong> — selisih {beban.selisih} penghuni. Pertimbangkan pemerataan saat ada penghuni baru.</>
            : <>Beban binaan merata: tiap fasil membina {beban.terbanyak.binaan} penghuni.</>}
        </div>
      )}
    </section>
  );
}

export default function AdminMonitoring() {
  const { data, loading, error, reload } = useFetch(() => api.get('/dashboard/admin'), []);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox message={error} onRetry={reload} />;

  const { master, sesiHariIni, sesiSekarang: s, perGedung, tindakLanjut: t, tren } = data;
  const occupancy = master.kamar ? Math.round((master.kamarTerisi / master.kamar) * 100) : 0;
  const alerts = buildAlerts(t, data.tanggal);
  const urgent = alerts.some(a => a.level === 'mendesak');

  return (
    <>
      <PageHeader title="Monitoring Asrama" subtitle={`Kondisi seluruh asrama hari ini • ${fmtDate(data.tanggal)}`}>
        <button className="btn btn-outline btn-sm" onClick={reload}>↻ Muat ulang</button>
      </PageHeader>

      <div className={`session-banner ${s.aktif ? 'on' : 'off'}`}>
        {s.aktif
          ? <>🟢 <strong>Sesi {s.label} sedang berlangsung</strong> — ditutup dalam {fmtMinutes(s.sisaMenit)}</>
          : <>⏱️ Tidak ada sesi berjalan. Sesi <strong>{s.label}</strong> dibuka dalam {fmtMinutes(s.bukaDalamMenit)}</>}
      </div>

      <div className="stat-grid">
        <StatCard label="Penghuni Aktif" value={master.penghuni} tone="green" />
        <StatCard label="Fasilitator" value={master.fasil} tone="blue" />
        <StatCard label="Gedung" value={master.gedung} tone="gray" />
        <StatCard label="Kamar Terisi" value={`${master.kamarTerisi}/${master.kamar}`} tone="amber" hint={`${occupancy}% terisi`} />
      </div>

      <div className="grid-2 dash-row">
        <SessionCard title="Subuh" data={sesiHariIni.subuh} />
        <SessionCard title="Malam" data={sesiHariIni.malam} />
      </div>

      <div className="grid-dash dash-row">
        <KepatuhanFasil data={data.kepatuhanFasil} />
        <section className="card">
          <div className="card-head">
            <h3>Perlu Ditindaklanjuti</h3>
            <span className={`count-badge ${alerts.length ? (urgent ? 'danger' : 'warn') : ''}`}>{alerts.length}</span>
          </div>
          {!alerts.length ? <Empty>✅ Tidak ada yang perlu ditindaklanjuti.</Empty> : (
            <ul className="alert-list">{alerts.map(a => <AlertCard key={a.key} alert={a} />)}</ul>
          )}
        </section>
      </div>

      <RekapGedung rows={perGedung} dibuka={data.sesiDibuka} />

      <section className="card">
        <h3>Tren Kehadiran 7 Hari</h3>
        <LineChart points={tren} />
      </section>
    </>
  );
}
