const prisma = require('../config/database');
const ExcelJS = require('exceljs');
const { ASRAMA_LOCATIONS, haversineDistance } = require('../utils/geoCheck');
const {
	SESI, num, toDateKey, todayKey, addDays, percent, sessionStatus, focusSession, ensureAlpa
} = require('../utils/attendance');

const HADIR_SQL = "p.status IN ('hadir','terlambat')";
const query = (sql, ...params) => prisma.$queryRawUnsafe(sql, ...params);

function monthRange(dateKey) {
	const [y, m] = dateKey.split('-').map(Number);
	const last = new Date(y, m, 0).getDate();
	const mm = String(m).padStart(2, '0');
	return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

const isDateKey = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const formatReportDate = value => {
	const [year, month, day] = value.split('-').map(Number);
	return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
		.format(new Date(year, month - 1, day));
};

function exportFilterSummary(filters) {
	const details = [
		filters.sesi && `Sesi ${SESI[filters.sesi]?.label || filters.sesi}`,
		filters.status && `Status ${filters.status}`,
		filters.gedung_id && `ID gedung ${filters.gedung_id}`,
		filters.kamar_id && `ID kamar ${filters.kamar_id}`,
		filters.fasil_id && `Fasil ${filters.fasil_id}`,
		filters.q && `Kata kunci "${String(filters.q).trim()}"`,
		filters.fasil_q && `Fasil "${String(filters.fasil_q).trim()}"`
	].filter(Boolean);
	return details.length ? ` • Filter: ${details.join(', ')}` : '';
}

function zeroCounts() {
	return { hadir: 0, izin: 0, alpa: 0, belum: 0, total: 0, persen: 0 };
}

function attendancePercent(hadir, izin, alpa) {
	const total = num(hadir) + num(izin) + num(alpa);
	return percent(num(hadir), total);
}

async function sendExcel(ctx, filename, sheetName, headers, rows, { title, subtitle }) {
	const workbook = new ExcelJS.Workbook();
	workbook.creator = 'Portal Asrama UNAND';
	workbook.title = title;
	workbook.subject = subtitle;
	workbook.created = new Date();
	workbook.modified = workbook.created;
	const worksheet = workbook.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 5 }] });
	worksheet.columns = headers.map((header, index) => {
		const width = rows.reduce((max, row) => Math.max(max, String(row[index] ?? '').length), header.length);
		return { key: `column${index + 1}`, width: Math.min(48, Math.max(12, width + 2)) };
	});

	const titleRow = worksheet.addRow(['PORTAL ASRAMA • UNIVERSITAS ANDALAS']);
	worksheet.mergeCells(1, 1, 1, headers.length);
	titleRow.height = 34;
	titleRow.eachCell({ includeEmpty: true }, cell => {
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF075933' } };
		cell.font = { name: 'Aptos Display', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
		cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
	});

	const subtitleRow = worksheet.addRow([title]);
	worksheet.mergeCells(2, 1, 2, headers.length);
	subtitleRow.height = 26;
	subtitleRow.eachCell({ includeEmpty: true }, cell => {
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F6EE' } };
		cell.font = { name: 'Aptos', size: 12, bold: true, color: { argb: 'FF075933' } };
		cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
	});

	const exportedAt = new Intl.DateTimeFormat('id-ID', {
		dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta'
	}).format(new Date());
	const metadataRow = worksheet.addRow([`${subtitle}  •  ${rows.length} baris  •  Diekspor ${exportedAt} WIB`]);
	worksheet.mergeCells(3, 1, 3, headers.length);
	metadataRow.height = 22;
	metadataRow.eachCell({ includeEmpty: true }, cell => {
		cell.font = { name: 'Aptos', size: 10, color: { argb: 'FF475569' } };
		cell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
	});
	worksheet.addRow([]);
	worksheet.getRow(4).height = 8;

	const headerRow = worksheet.addRow(headers);
	headerRow.height = 32;
	headerRow.eachCell(cell => {
		cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B7A48' } };
		cell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
		cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
		cell.border = { bottom: { style: 'medium', color: { argb: 'FF075933' } } };
	});

	rows.forEach((values, index) => {
		const row = worksheet.addRow(values);
		row.height = 23;
		row.eachCell({ includeEmpty: true }, (cell, columnNumber) => {
			const header = headers[columnNumber - 1].toLowerCase();
			cell.font = { name: 'Aptos', size: 10, color: { argb: 'FF1F2937' } };
			cell.alignment = { vertical: 'middle', wrapText: true };
			cell.border = { bottom: { style: 'hair', color: { argb: 'FFE2E8F0' } } };
			if (index % 2 === 1) {
				cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F8F5' } };
			}
			if (typeof cell.value === 'number') {
				cell.numFmt = header.includes('persentase') ? '0.0"%"'
					: header.includes('latitude') || header.includes('longitude') ? '0.000000' : '#,##0';
				cell.alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
			}
			if (header === 'status') {
				const status = String(cell.value).toLowerCase();
				const colors = {
					hadir: ['FFE8F6EE', 'FF075933'],
					terlambat: ['FFFFF4D6', 'FF92400E'],
					izin: ['FFFFF4D6', 'FF92400E'],
					alpa: ['FFFEE2E2', 'FFB91C1C']
				};
				const [fill, color] = colors[status] || [];
				if (fill) {
					cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
					cell.font = { name: 'Aptos', size: 10, bold: true, color: { argb: color } };
				}
			}
			if (header.includes('persentase') && typeof cell.value === 'number') {
				cell.font = {
					name: 'Aptos', size: 10, bold: true,
					color: { argb: cell.value >= 85 ? 'FF075933' : 'FFB45309' }
				};
			}
		});
	});
	worksheet.autoFilter = {
		from: { row: headerRow.number, column: 1 },
		to: { row: headerRow.number + rows.length, column: headers.length }
	};
	worksheet.pageSetup = {
		orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
		paperSize: 9, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 }
	};
	worksheet.headerFooter.oddFooter = '&LPortal Asrama UNAND&CHalaman &P dari &N&RInternal';
	const buffer = await workbook.xlsx.writeBuffer();
	ctx.set('Content-Disposition', `attachment; filename="${filename}"`);
	ctx.type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
	ctx.body = Buffer.from(buffer);
}

/** Hitung kartu hari ini per sesi untuk sekelompok penghuni (semua / binaan). */
async function todayCards(today, fasilNim) {
	const scope = fasilNim ? 'AND u.fasil_id = ?' : '';
	const params = fasilNim ? [fasilNim] : [];
	const [{ total }] = await query(
		`SELECT COUNT(*) AS total FROM \`user\` u WHERE u.role = 'penghuni' AND u.aktif = 1 ${scope}`, ...params
	);
	const rows = await query(
		`SELECT p.sesi, p.status, COUNT(*) AS c FROM presensi p JOIN \`user\` u ON u.nim = p.nim
		 WHERE p.tanggal = ? AND u.role = 'penghuni' AND u.aktif = 1 ${scope} GROUP BY p.sesi, p.status`,
		today, ...params
	);
	const result = { subuh: zeroCounts(), malam: zeroCounts() };
	for (const key of Object.keys(result)) result[key].total = num(total);
	for (const row of rows) {
		const bucket = result[row.sesi];
		if (row.status === 'hadir' || row.status === 'terlambat') bucket.hadir += num(row.c);
		else bucket[row.status] += num(row.c);
	}
	for (const bucket of Object.values(result)) {
		bucket.belum = Math.max(0, bucket.total - bucket.hadir - bucket.izin - bucket.alpa);
		bucket.persen = percent(bucket.hadir, bucket.total);
	}
	return result;
}

const ALPA_BERUNTUN_MIN = 3; // sesi alpa berturut-turut yang dianggap mendesak
const KEHADIRAN_RENDAH_PERSEN = 50; // kehadiran 7 hari penghuni di bawah ini perlu perhatian (dashboard fasil)

/**
 * Kepatuhan binaan per fasilitator (hari ini & 7 hari terakhir) dan daftar penghuni
 * dengan alpa berturut-turut. Riwayat 60 hari terakhir dipakai untuk menghitung beruntun.
 */
async function fasilCompliance(today, from7) {
	const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
	const fasils = await query(
		`SELECT f.nim, f.nama, g.nama AS gedung
		 FROM \`user\` f LEFT JOIN gedung g ON g.id = f.gedung_id
		 WHERE f.role = 'fasil' AND f.aktif = 1 ORDER BY f.nama`
	);
	const residents = await query(
		`SELECT u.nim, u.nama, u.fasil_id, g.nama AS gedung, k.no_kamar
		 FROM \`user\` u LEFT JOIN kamar k ON k.id = u.kamar_id LEFT JOIN gedung g ON g.id = k.gedung_id
		 WHERE u.role = 'penghuni' AND u.aktif = 1`
	);
	const history = await query(
		`SELECT p.nim, DATE_FORMAT(p.tanggal, '%Y-%m-%d') AS tanggal, p.sesi, p.status
		 FROM presensi p JOIN \`user\` u ON u.nim = p.nim
		 WHERE u.role = 'penghuni' AND u.aktif = 1 AND p.tanggal BETWEEN ? AND ?
		 ORDER BY p.tanggal, FIELD(p.sesi, 'subuh', 'malam'), p.id`, addDays(today, -60), today
	);
	const rowsByNim = new Map();
	for (const row of history) {
		if (!rowsByNim.has(row.nim)) rowsByNim.set(row.nim, []);
		rowsByNim.get(row.nim).push(row);
	}

	const fasilByNim = new Map(fasils.map(f => [f.nim, f]));
	const stats = new Map(fasils.map(f => [f.nim, {
		nim: f.nim, nama: f.nama, gedung: f.gedung, binaan: 0,
		subuh: { hadir: 0, dibuka: nowMinutes >= SESI.subuh.start },
		malam: { hadir: 0, dibuka: nowMinutes >= SESI.malam.start },
		hadir7: 0, tercatat7: 0, beruntunOrang: 0, beruntunMaks: 0
	}]));
	const alpaBeruntun = [];

	for (const r of residents) {
		const rows = rowsByNim.get(r.nim) || [];
		let streak = 0;
		let sejak = null;
		for (let i = rows.length - 1; i >= 0 && rows[i].status === 'alpa'; i--) { streak++; sejak = rows[i].tanggal; }
		const fasil = fasilByNim.get(r.fasil_id);
		if (streak >= ALPA_BERUNTUN_MIN) {
			alpaBeruntun.push({
				nim: r.nim, nama: r.nama, sesi: streak, sejak, gedung: r.gedung, no_kamar: r.no_kamar,
				fasil: fasil ? fasil.nama : null
			});
		}
		const s = stats.get(r.fasil_id);
		if (!s) continue;
		s.binaan++;
		for (const row of rows) {
			const hadir = row.status === 'hadir' || row.status === 'terlambat';
			if (row.tanggal === today && hadir) s[row.sesi].hadir++;
			if (row.tanggal >= from7) { s.tercatat7++; if (hadir) s.hadir7++; }
		}
		if (streak >= ALPA_BERUNTUN_MIN) { s.beruntunOrang++; s.beruntunMaks = Math.max(s.beruntunMaks, streak); }
	}
	alpaBeruntun.sort((a, b) => b.sesi - a.sesi);

	const daftar = [...stats.values()].map(s => ({ ...s, persen7: percent(s.hadir7, s.tercatat7) }));
	const byLoad = [...daftar].sort((a, b) => b.binaan - a.binaan);
	const beban = byLoad.length >= 2 ? {
		terbanyak: { nama: byLoad[0].nama, binaan: byLoad[0].binaan },
		tersedikit: { nama: byLoad.at(-1).nama, binaan: byLoad.at(-1).binaan },
		selisih: byLoad[0].binaan - byLoad.at(-1).binaan
	} : null;
	return { kepatuhanFasil: { from: from7, to: today, daftar, beban }, alpaBeruntun };
}

async function adminDashboard(ctx) {
	await ensureAlpa();
	const today = todayKey();
	const [master] = await query(
		`SELECT
			(SELECT COUNT(*) FROM \`user\` WHERE role = 'penghuni' AND aktif = 1) AS penghuni,
			(SELECT COUNT(*) FROM \`user\` WHERE role = 'fasil' AND aktif = 1) AS fasil,
			(SELECT COUNT(*) FROM gedung) AS gedung,
			(SELECT COUNT(*) FROM kamar) AS kamar,
			(SELECT COUNT(DISTINCT kamar_id) FROM \`user\` WHERE role = 'penghuni' AND aktif = 1 AND kamar_id IS NOT NULL) AS kamar_terisi`
	);

	const sesiCols = Object.keys(SESI).map(k => `
			COALESCE(SUM(p.sesi = '${k}' AND ${HADIR_SQL}), 0) AS ${k}_hadir,
			COALESCE(SUM(p.sesi = '${k}' AND p.status = 'izin'), 0) AS ${k}_izin,
			COALESCE(SUM(p.sesi = '${k}' AND p.status = 'alpa'), 0) AS ${k}_alpa`).join(',');
	const perGedung = (await query(
		`SELECT g.id, g.nama, COUNT(DISTINCT u.nim) AS penghuni, ${sesiCols}
		 FROM gedung g
		 LEFT JOIN kamar k ON k.gedung_id = g.id
		 LEFT JOIN \`user\` u ON u.kamar_id = k.id AND u.role = 'penghuni' AND u.aktif = 1
		 LEFT JOIN presensi p ON p.nim = u.nim AND p.tanggal = ?
		 GROUP BY g.id, g.nama ORDER BY penghuni DESC, g.nama`, today
	)).map(r => {
		const penghuni = num(r.penghuni);
		const row = { id: r.id, nama: r.nama, penghuni };
		for (const k of Object.keys(SESI)) {
			const c = { hadir: num(r[`${k}_hadir`]), izin: num(r[`${k}_izin`]), alpa: num(r[`${k}_alpa`]) };
			row[k] = { ...c, belum: Math.max(0, penghuni - c.hadir - c.izin - c.alpa) };
		}
		return row;
	});
	const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
	const sesiDibuka = Object.fromEntries(Object.entries(SESI).map(([k, s]) => [k, nowMin >= s.start]));

	const izinTertunda = (await query(
		`SELECT i.id, i.nim, u.nama, DATE_FORMAT(i.tanggal, '%Y-%m-%d') AS tanggal,
			DATEDIFF(NOW(), i.created_at) AS hari, f.nama AS fasil
		 FROM izin i JOIN \`user\` u ON u.nim = i.nim LEFT JOIN \`user\` f ON f.nim = u.fasil_id
		 WHERE i.status_izin = 'pending' AND i.created_at < (NOW() - INTERVAL 2 DAY)
		 ORDER BY i.created_at`
	)).map(r => ({ ...r, hari: num(r.hari) }));

	const from = addDays(today, -6);
	const { kepatuhanFasil, alpaBeruntun } = await fasilCompliance(today, from);
	const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
	const cards = await todayCards(today);
	const alpaHariIni = Object.entries(SESI)
		.filter(([key, s]) => nowMinutes > s.end && cards[key].alpa > 0)
		.map(([key, s]) => ({ sesi: key, label: s.label, jumlah: cards[key].alpa, ditutup: s.endTime.slice(0, 5) }));

	const trendRows = await query(
		`SELECT DATE_FORMAT(p.tanggal, '%Y-%m-%d') AS tanggal, SUM(${HADIR_SQL}) AS hadir, COUNT(*) AS total
		 FROM presensi p JOIN \`user\` u ON u.nim = p.nim
		 WHERE p.tanggal BETWEEN ? AND ? AND u.role = 'penghuni' GROUP BY p.tanggal`, from, today
	);
	const trendMap = new Map(trendRows.map(r => [r.tanggal, r]));
	const tren = Array.from({ length: 7 }, (_, i) => {
		const tanggal = addDays(from, i);
		const row = trendMap.get(tanggal);
		return { tanggal, persen: row ? percent(num(row.hadir), num(row.total)) : null };
	});

	ctx.body = {
		tanggal: today,
		master: {
			penghuni: num(master.penghuni), fasil: num(master.fasil), gedung: num(master.gedung),
			kamar: num(master.kamar), kamarTerisi: num(master.kamar_terisi)
		},
		sesiHariIni: cards,
		sesiSekarang: sessionStatus(),
		perGedung,
		sesiDibuka,
		kepatuhanFasil,
		tindakLanjut: {
			alpaBeruntun,
			izinTertunda,
			alpaHariIni
		},
		tren
	};
}

async function fasilDashboard(ctx) {
	await ensureAlpa();
	const me = ctx.state.user.nim;
	const today = todayKey();
	const focus = focusSession();

	const kartu = await todayCards(today, me);
	const [{ total: binaanTotal }] = await query(
		"SELECT COUNT(*) AS total FROM `user` WHERE role = 'penghuni' AND aktif = 1 AND fasil_id = ?", me
	);

	const belumAbsen = (await query(
		`SELECT u.nim, u.nama FROM \`user\` u
		 WHERE u.role = 'penghuni' AND u.aktif = 1 AND u.fasil_id = ?
		   AND NOT EXISTS (SELECT 1 FROM presensi p WHERE p.nim = u.nim AND p.tanggal = ? AND p.sesi = ?)
		 ORDER BY u.nama`, me, today, focus
	));

	const pendingTotal = num((await query(
		`SELECT COUNT(*) AS c FROM izin i JOIN \`user\` u ON u.nim = i.nim
		 WHERE i.status_izin = 'pending' AND u.fasil_id = ?`, me
	))[0].c);
	const izinPending = await query(
		`SELECT i.id, i.nim, u.nama, DATE_FORMAT(i.tanggal, '%Y-%m-%d') AS tanggal, i.alasan, i.file_bukti,
			DATE_FORMAT(i.created_at, '%Y-%m-%d %H:%i') AS diajukan
		 FROM izin i JOIN \`user\` u ON u.nim = i.nim
		 WHERE i.status_izin = 'pending' AND u.fasil_id = ?
		 ORDER BY i.created_at LIMIT 5`, me
	);

	const since = addDays(today, -14);
	const history = await query(
		`SELECT p.nim, u.nama, DATE_FORMAT(p.tanggal, '%Y-%m-%d') AS tanggal, p.sesi, p.status
		 FROM presensi p JOIN \`user\` u ON u.nim = p.nim
		 WHERE u.fasil_id = ? AND u.role = 'penghuni' AND u.aktif = 1 AND p.tanggal >= ?
		 ORDER BY p.tanggal, FIELD(p.sesi, 'subuh', 'malam')`, me, since
	);
	const now = new Date();
	const monday = toDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)));
	const byNim = new Map();
	for (const row of history) {
		if (!byNim.has(row.nim)) byNim.set(row.nim, { nim: row.nim, nama: row.nama, rows: [] });
		byNim.get(row.nim).rows.push(row);
	}
	const perhatian = [];
	for (const entry of byNim.values()) {
		const alpaMinggu = entry.rows.filter(r => r.status === 'alpa' && r.tanggal >= monday).length;
		let berturut = 0;
		for (let i = entry.rows.length - 1; i >= 0 && entry.rows[i].status === 'alpa'; i--) berturut++;
		if (alpaMinggu >= 3 || berturut >= 2) perhatian.push({ nim: entry.nim, nama: entry.nama, alpaMinggu, berturut });
	}
	perhatian.sort((a, b) => b.alpaMinggu - a.alpaMinggu || b.berturut - a.berturut);

	// Binaan dengan kehadiran 7 hari terakhir di bawah batas.
	const from7 = addDays(today, -6);
	const kehadiranRendah = [];
	for (const entry of byNim.values()) {
		const rows7 = entry.rows.filter(r => r.tanggal >= from7);
		if (!rows7.length) continue;
		const hadir = rows7.filter(r => r.status === 'hadir' || r.status === 'terlambat').length;
		const persen = percent(hadir, rows7.length);
		if (persen < KEHADIRAN_RENDAH_PERSEN) {
			kehadiranRendah.push({ nim: entry.nim, nama: entry.nama, hadir, total: rows7.length, persen });
		}
	}
	kehadiranRendah.sort((a, b) => a.persen - b.persen || a.nama.localeCompare(b.nama));

	const month = monthRange(today);
	const [monthRow] = await query(
		`SELECT COALESCE(SUM(${HADIR_SQL}), 0) AS hadir,
			COALESCE(SUM(p.status = 'izin'), 0) AS izin, COALESCE(SUM(p.status = 'alpa'), 0) AS alpa
		 FROM presensi p JOIN \`user\` u ON u.nim = p.nim
		 WHERE u.fasil_id = ? AND u.role = 'penghuni' AND p.tanggal BETWEEN ? AND ?`,
		me, month.from, today
	);
	const bulan = { hadir: num(monthRow.hadir), izin: num(monthRow.izin), alpa: num(monthRow.alpa) };
	const bulanTotal = bulan.hadir + bulan.izin + bulan.alpa;

	ctx.body = {
		tanggal: today,
		binaan: num(binaanTotal),
		fokusSesi: focus,
		kartu,
		sesiSekarang: sessionStatus(),
		belumAbsen,
		izinPending: { total: pendingTotal, daftar: izinPending },
		perhatian,
		kehadiranRendah: { batas: KEHADIRAN_RENDAH_PERSEN, dari: from7, sampai: today, daftar: kehadiranRendah },
		bulanIni: { ...bulan, total: bulanTotal, persen: attendancePercent(bulan.hadir, bulan.izin, bulan.alpa) }
	};
}

/* ------------------------------ REKAP ------------------------------ */

async function rekap(ctx) {
	await ensureAlpa();
	const user = ctx.state.user;
	const q = ctx.query;
	const month = monthRange(todayKey());
	const from = isDateKey(q.from) ? q.from : month.from;
	const to = isDateKey(q.to) ? q.to : month.to;
	if (from > to) ctx.throw(400, 'Rentang tanggal tidak valid');
	const sesi = SESI[q.sesi] ? q.sesi : null;
	const mode = user.role === 'fasil' ? 'penghuni' : (['gedung', 'penghuni', 'fasil'].includes(q.mode) ? q.mode : 'gedung');

	const joinParams = [from, to];
	let join = `p.nim = u.nim AND p.tanggal BETWEEN ? AND ?`;
	if (sesi) { join += ' AND p.sesi = ?'; joinParams.push(sesi); }

	let where = "u.role = 'penghuni'";
	const whereParams = [];
	if (user.role === 'fasil') { where += ' AND u.fasil_id = ?'; whereParams.push(user.nim); }
	else {
		if (q.gedung_id) { where += ' AND g.id = ?'; whereParams.push(Number(q.gedung_id)); }
		if (q.kamar_id) { where += ' AND k.id = ?'; whereParams.push(Number(q.kamar_id)); }
		if (q.fasil_id) { where += ' AND u.fasil_id = ?'; whereParams.push(String(q.fasil_id)); }
	}
	const keyword = String(q.q || '').trim();
	if (keyword) {
		const match = `%${keyword.toLowerCase()}%`;
		where += user.role === 'fasil'
			? ' AND (LOWER(u.nama) LIKE ? OR LOWER(u.nim) LIKE ?)'
			: ' AND (LOWER(u.nama) LIKE ? OR LOWER(u.nim) LIKE ? OR LOWER(f.nama) LIKE ? OR LOWER(f.nim) LIKE ? OR LOWER(g.nama) LIKE ?)';
		whereParams.push(match, match);
		if (user.role !== 'fasil') whereParams.push(match, match, match);
	}

	const rows = await query(
		`SELECT u.nim, u.nama, u.fasil_id, f.nama AS fasil_nama, g.id AS gedung_id, g.nama AS gedung,
			k.id AS kamar_id, k.no_kamar,
			COALESCE(SUM(${HADIR_SQL}), 0) AS hadir, COALESCE(SUM(p.status = 'izin'), 0) AS izin,
			COALESCE(SUM(p.status = 'alpa'), 0) AS alpa
		 FROM \`user\` u
		 LEFT JOIN kamar k ON k.id = u.kamar_id
		 LEFT JOIN gedung g ON g.id = k.gedung_id
		 LEFT JOIN \`user\` f ON f.nim = u.fasil_id
		 LEFT JOIN presensi p ON ${join}
		 WHERE ${where}
		 GROUP BY u.nim, u.nama, u.fasil_id, f.nama, g.id, g.nama, k.id, k.no_kamar
		 ORDER BY u.nama`,
		...joinParams, ...whereParams
	);

	const groups = new Map();
	for (const r of rows) {
		let key, nama, sub, filter;
		if (mode === 'penghuni') {
			key = r.nim; nama = r.nama;
			sub = user.role === 'fasil' ? r.nim : `${r.nim} • ${r.gedung ? `${r.gedung} / ${r.no_kamar}` : 'Belum ada kamar'}`;
			filter = { q: r.nim };
		} else if (mode === 'fasil') {
			key = r.fasil_id || '-'; nama = r.fasil_nama || 'Belum punya fasil'; sub = r.fasil_id || '';
			filter = r.fasil_id ? { fasil_id: r.fasil_id } : {};
		} else {
			key = r.gedung_id || 0; nama = r.gedung || 'Belum punya kamar'; sub = '';
			filter = r.gedung_id ? { gedung_id: r.gedung_id } : {};
		}
		if (!groups.has(key)) groups.set(key, { key, nama, sub, filter, penghuni: 0, hadir: 0, izin: 0, alpa: 0 });
		const g = groups.get(key);
		g.penghuni += 1;
		g.hadir += num(r.hadir); g.izin += num(r.izin); g.alpa += num(r.alpa);
	}
	const data = [...groups.values()].map(g => {
		const total = g.hadir + g.izin + g.alpa;
		return { ...g, total, persen: attendancePercent(g.hadir, g.izin, g.alpa) };
	});
	data.sort((a, b) => a.nama.localeCompare(b.nama));
	ctx.body = { mode, from, to, sesi, rows: data };
}

async function rekapExport(ctx) {
	await rekap(ctx);
	const { mode, from, to, sesi, rows } = ctx.body;
	const header = [
		mode === 'gedung' ? 'Gedung' : mode === 'fasil' ? 'Fasil' : 'Nama Penghuni',
		'Keterangan', 'Jumlah Hadir (termasuk terlambat)', 'Izin', 'Alpa', 'Persentase Hadir (%)'
	];
	const dataRows = rows.map(r => [r.nama, r.sub, r.hadir, r.izin, r.alpa, r.persen]);
	const modeLabel = mode === 'gedung' ? 'Per Gedung' : mode === 'fasil' ? 'Per Fasil' : 'Per Penghuni';
	await sendExcel(ctx, `rekap-${mode}.xlsx`, `Rekap ${mode}`, header, dataRows, {
		title: `Rekap Kehadiran ${modeLabel}`,
		subtitle: `Periode ${formatReportDate(from)} sampai ${formatReportDate(to)}${exportFilterSummary(ctx.query)}`
	});
}

/* ----------------------------- RIWAYAT ----------------------------- */

function riwayatQuery(q) {
	const month = monthRange(todayKey());
	const from = isDateKey(q.from) ? q.from : month.from;
	const to = isDateKey(q.to) ? q.to : month.to;
	let where = 'p.tanggal BETWEEN ? AND ?';
	const params = [from, to];
	if (q.gedung_id) { where += ' AND g.id = ?'; params.push(Number(q.gedung_id)); }
	if (q.kamar_id) { where += ' AND k.id = ?'; params.push(Number(q.kamar_id)); }
	if (q.fasil_id) { where += ' AND u.fasil_id = ?'; params.push(String(q.fasil_id)); }
	if (SESI[q.sesi]) { where += ' AND p.sesi = ?'; params.push(q.sesi); }
	if (['hadir', 'izin', 'alpa', 'terlambat'].includes(q.status)) { where += ' AND p.status = ?'; params.push(q.status); }
	if (q.q && String(q.q).trim()) {
		const keyword = `%${String(q.q).trim().toLowerCase()}%`;
		where += ' AND (LOWER(u.nama) LIKE ? OR LOWER(u.nim) LIKE ?)';
		params.push(keyword, keyword);
	}
	if (q.fasil_q && String(q.fasil_q).trim()) {
		const keyword = `%${String(q.fasil_q).trim().toLowerCase()}%`;
		where += ' AND (LOWER(f.nama) LIKE ? OR LOWER(f.nim) LIKE ?)';
		params.push(keyword, keyword);
	}
	const base = `FROM presensi p
		JOIN \`user\` u ON u.nim = p.nim
		LEFT JOIN kamar k ON k.id = u.kamar_id
		LEFT JOIN gedung g ON g.id = k.gedung_id
		LEFT JOIN \`user\` f ON f.nim = u.fasil_id
		WHERE ${where}`;
	return { base, params };
}

const RIWAYAT_COLUMNS = `p.id, DATE_FORMAT(p.tanggal, '%Y-%m-%d') AS tanggal, TIME_FORMAT(p.jam, '%H:%i:%s') AS jam,
	p.sesi, p.status, p.foto_wajah, p.lat, p.\`long\` AS lng, p.keterangan, u.nim, u.nama,
	g.id AS gedung_id, g.nama AS gedung, k.id AS kamar_id, k.no_kamar, f.nim AS fasil_nim, f.nama AS fasil_nama`;
const RIWAYAT_ORDER = 'ORDER BY p.tanggal DESC, p.jam DESC, p.id DESC';

function mapRiwayat(r) {
	const hasProof = r.status === 'hadir' || r.status === 'terlambat';
	const lat = hasProof && r.lat !== null ? Number(r.lat) : null;
	const lng = hasProof && r.lng !== null ? Number(r.lng) : null;
	let jarak = null;
	const point = ASRAMA_LOCATIONS.find(a => a.nama === r.gedung);
	if (lat !== null && lng !== null && point) jarak = Math.round(haversineDistance(lat, lng, point.lat, point.lng));
	return {
		id: r.id, tanggal: r.tanggal, jam: hasProof ? r.jam : null, sesi: r.sesi, status: r.status,
		nim: r.nim, nama: r.nama, gedung: r.gedung, kamar: r.no_kamar, fasil: r.fasil_nama,
		foto: hasProof ? r.foto_wajah : null, lat, lng, jarak, keterangan: r.keterangan
	};
}

async function riwayat(ctx) {
	await ensureAlpa();
	const perPage = Math.min(50, Math.max(20, Number(ctx.query.per_page) || 20));
	const page = Math.max(1, Number(ctx.query.page) || 1);
	const { base, params } = riwayatQuery(ctx.query);
	const [{ total }] = await query(`SELECT COUNT(*) AS total ${base}`, ...params);
	const rows = await query(
		`SELECT ${RIWAYAT_COLUMNS} ${base} ${RIWAYAT_ORDER} LIMIT ${perPage} OFFSET ${(page - 1) * perPage}`, ...params
	);
	ctx.body = { rows: rows.map(mapRiwayat), total: num(total), page, perPage };
}

async function riwayatExport(ctx) {
	const { base, params } = riwayatQuery(ctx.query);
	const rows = (await query(`SELECT ${RIWAYAT_COLUMNS} ${base} ${RIWAYAT_ORDER} LIMIT 20000`, ...params)).map(mapRiwayat);
	const header = ['Tanggal', 'Jam', 'NIM', 'Nama Penghuni', 'Gedung', 'Kamar', 'Sesi', 'Status', 'Latitude', 'Longitude', 'Jarak (m)', 'Nama Fasil', 'Keterangan'];
	const dataRows = rows.map(r => [
		r.tanggal, r.jam, r.nim, r.nama, r.gedung, r.kamar, r.sesi === 'subuh' ? 'Subuh' : 'Malam',
		({ hadir: 'Hadir', terlambat: 'Terlambat', izin: 'Izin', alpa: 'Alpa' })[r.status] || r.status,
		r.lat, r.lng, r.jarak, r.fasil, r.keterangan
	]);
	const range = monthRange(todayKey());
	const from = isDateKey(ctx.query.from) ? ctx.query.from : range.from;
	const to = isDateKey(ctx.query.to) ? ctx.query.to : range.to;
	await sendExcel(ctx, 'riwayat-presensi.xlsx', 'Riwayat Presensi', header, dataRows, {
		title: 'Riwayat Detail Presensi',
		subtitle: `Periode ${formatReportDate(from)} sampai ${formatReportDate(to)}${exportFilterSummary(ctx.query)}`
	});
}

/* ------------------------- KALENDER BINAAN ------------------------- */

async function kalenderBinaan(ctx) {
	const { nim } = ctx.params;
	const user = ctx.state.user;
	const [resident] = await query(
		"SELECT nim, nama, fasil_id FROM `user` WHERE nim = ? AND role = 'penghuni' LIMIT 1", nim
	);
	if (!resident) ctx.throw(404, 'Penghuni tidak ditemukan');
	if (user.role === 'fasil' && resident.fasil_id !== user.nim) ctx.throw(403, 'Penghuni ini bukan binaan Anda');

	const bulan = /^\d{4}-\d{2}$/.test(ctx.query.bulan || '') ? ctx.query.bulan : todayKey().slice(0, 7);
	const range = monthRange(`${bulan}-01`);
	const rows = await query(
		`SELECT p.id, DATE_FORMAT(p.tanggal, '%Y-%m-%d') AS tanggal, p.sesi, p.status, p.keterangan
		 FROM presensi p WHERE p.nim = ? AND p.tanggal BETWEEN ? AND ? ORDER BY p.tanggal`,
		nim, range.from, range.to
	);
	const hari = {};
	const ringkasan = { hadir: 0, izin: 0, alpa: 0 };
	for (const row of rows) {
		hari[row.tanggal] = hari[row.tanggal] || {};
		hari[row.tanggal][row.sesi] = { id: row.id, status: row.status, keterangan: row.keterangan };
		if (row.status === 'izin') ringkasan.izin++;
		else if (row.status === 'alpa') ringkasan.alpa++;
		else if (row.status === 'hadir' || row.status === 'terlambat') ringkasan.hadir++;
	}
	const izin = await query(
		`SELECT id, DATE_FORMAT(tanggal, '%Y-%m-%d') AS tanggal, alasan, file_bukti, status_izin,
			DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') AS diajukan
		 FROM izin WHERE nim = ? ORDER BY tanggal DESC, id DESC`, nim
	);
	ctx.body = {
		penghuni: { nim: resident.nim, nama: resident.nama },
		bulan, hari, ringkasan,
		koreksiFasil: process.env.FASIL_KOREKSI_ENABLED !== 'false',
		izin
	};
}

async function kalenderBinaanExport(ctx) {
	await kalenderBinaan(ctx);
	const { bulan, hari, penghuni } = ctx.body;
	const range = monthRange(`${bulan}-01`);
	const header = ['Tanggal', 'Nama Penghuni', 'NIM', 'Sesi', 'Status', 'Keterangan'];
	const dataRows = [];
	Object.entries(hari).sort(([a], [b]) => a.localeCompare(b)).forEach(([tanggal, sesiData]) => {
		['subuh', 'malam'].forEach(sesi => {
			const record = sesiData[sesi];
			if (record) {
				const status = ({ hadir: 'Hadir', terlambat: 'Terlambat', izin: 'Izin', alpa: 'Alpa' })[record.status] || record.status;
				dataRows.push([tanggal, penghuni.nama, penghuni.nim, SESI[sesi].label, status, record.keterangan || '']);
			}
		});
	});
	await sendExcel(ctx, `riwayat-binaan-${bulan}.xlsx`, 'Riwayat Presensi', header, dataRows, {
		title: `Riwayat Presensi Binaan • ${penghuni.nama}`,
		subtitle: `Periode ${formatReportDate(range.from)} sampai ${formatReportDate(range.to)} • NIM ${penghuni.nim}`
	});
}

module.exports = {
	adminDashboard, fasilDashboard, rekap, rekapExport, riwayat, riwayatExport,
	kalenderBinaan, kalenderBinaanExport
};
