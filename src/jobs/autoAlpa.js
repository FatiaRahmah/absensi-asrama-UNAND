const { ensureAlpa, catchUpAlpa } = require('../utils/attendance');

/**
 * Job otomatis: setiap sesi (Subuh 04:00–06:00, Malam 18:00–20:30) yang sudah berakhir
 * tanpa presensi/izin dicatat sebagai "alpa".
 * - Saat server start: mengejar SEMUA sesi yang terlewat selama server mati
 *   (berapa hari pun), sehingga hasilnya sama seperti server menyala terus.
 * - Selama server menyala: dicek tiap menit (idempoten).
 */
function startAutoAlpa({ intervalMs = 60 * 1000, backfillDays = 1 } = {}) {
	let running = false;
	const guard = async task => {
		if (running) return;
		running = true;
		try {
			await task();
		} catch (err) {
			console.error('Auto-alpa gagal:', err.message);
		} finally {
			running = false;
		}
	};

	guard(async () => {
		const total = await catchUpAlpa(new Date());
		if (total > 0) console.log(`⏰ Auto-alpa: ${total} sesi terlewat dicatat sebagai alpa`);
	});
	const timer = setInterval(() => guard(() => ensureAlpa(new Date(), backfillDays)), intervalMs);
	console.log('⏰ Auto-alpa aktif (sesi Subuh & Malam setiap hari)');
	return () => clearInterval(timer);
}

module.exports = { startAutoAlpa };
